import type { CueSegment, RenderSchedule } from '@/types/render';
import type { TripProject } from '@/types/trip';

const MIN_HOLD_DURATION_MS = 500;
const MAX_HOLD_DURATION_MS = 15_000;

function normalizeDurationPreset(preset: unknown): 'auto' | 15 | 30 | 60 {
  return preset === 15 || preset === 30 || preset === 60 ? preset : 'auto';
}

/**
 * Compute deterministic segment timing across Intro, Stops, Travel Legs, and Outro.
 * Honors Auto duration or fixed 15s / 30s / 60s presets cleanly.
 */
export function buildRenderSchedule(project: TripProject): RenderSchedule {
  const { stops, legs, settings } = project;
  if (stops.length === 0) {
    return {
      segments: [{ type: 'intro', startMs: 0, endMs: 3000 }],
      totalDurationMs: 3000,
    };
  }

  interface DraftSeg {
    type: CueSegment['type'];
    stopIndex?: number;
    stopId?: string;
    legIndex?: number;
    legId?: string;
    baseMs: number;
    minMs: number;
  }

  const drafts: DraftSeg[] = [];

  if (settings.showIntro) {
    drafts.push({ type: 'intro', baseMs: 2000, minMs: 1100 });
  }

  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    const hasPhotos = stop.featuredPhotoIds.length > 0;
    // Photo-free stops (home departure, return, or layover) get a crisp 1.15s camera beat
    const rawHold = stop.holdDurationMs;
    const boundedHold =
      typeof rawHold === 'number' && Number.isFinite(rawHold)
        ? Math.max(MIN_HOLD_DURATION_MS, Math.min(MAX_HOLD_DURATION_MS, Math.round(rawHold)))
        : undefined;
    const baseStopMs = boundedHold ?? (hasPhotos ? 3200 : 1150);
    const minStopMs = hasPhotos ? 1500 : 650;
    drafts.push({
      type: 'stop',
      stopIndex: i,
      stopId: stop.id,
      baseMs: baseStopMs,
      minMs: minStopMs,
    });

    if (i < legs.length) {
      const leg = legs[i];
      // Scale leg travel duration smoothly by log10(distance) so long flights breathe nicely
      const safeDistKm = Number.isFinite(leg.distanceKm) ? Math.max(10, leg.distanceKm) : 10;
      const distFactor = Math.max(0, Math.min(1, Math.log10(safeDistKm) / 3.8));
      const baseLegMs = Math.round(1600 + distFactor * 1200);
      drafts.push({
        type: 'leg',
        legIndex: i,
        legId: leg.id,
        baseMs: baseLegMs,
        minMs: 900,
      });
    }
  }

  if (settings.showOutroStats) {
    drafts.push({ type: 'outro', baseMs: 2800, minMs: 1600 });
  }

  const durationPreset = normalizeDurationPreset(settings.durationPreset);
  const naturalTotalMs = drafts.reduce((sum, d) => sum + d.baseMs, 0);
  const targetTotalMs =
    durationPreset === 'auto'
      ? Math.max(10_000, Math.min(75_000, naturalTotalMs))
      : durationPreset * 1000;

  const scale = naturalTotalMs > 0 ? targetTotalMs / naturalTotalMs : 1;

  // Apply proportional scaling with floor clamping
  const durations = drafts.map((d) => Math.max(d.minMs, Math.round(d.baseMs * scale)));
  const minTotal = drafts.reduce((a, b) => a + b.minMs, 0);
  const initialTotal = durations.reduce((a, b) => a + b, 0);

  // Normalize fixed presets to targetTotalMs exactly,
  // enforce auto 10_000ms lower bound (exact 10_000ms when 10_000 >= minTotal),
  // and cap auto presets at 75_000ms proportionally
  const shouldNormalizeAutoFloor =
    durationPreset === 'auto' &&
    naturalTotalMs < 10_000 &&
    10_000 >= minTotal &&
    initialTotal !== 10_000;
  const shouldNormalizeAutoCap =
    durationPreset === 'auto' && targetTotalMs <= 75_000 && initialTotal > 75_000;
  const shouldNormalizeExact =
    durationPreset !== 'auto' || shouldNormalizeAutoFloor || shouldNormalizeAutoCap;

  if (shouldNormalizeExact && drafts.length > 0) {
    const normalizeTargetMs =
      durationPreset === 'auto' ? (shouldNormalizeAutoFloor ? 10_000 : 75_000) : targetTotalMs;
    const floorClamped = drafts.some((d) => Math.round(d.baseMs * scale) < d.minMs);

    if (normalizeTargetMs >= minTotal) {
      if (floorClamped || shouldNormalizeAutoCap) {
        const remainingTarget = normalizeTargetMs - minTotal;
        const baseAboveMin = drafts.reduce((a, d) => a + Math.max(0, d.baseMs - d.minMs), 0);
        if (baseAboveMin > 0) {
          for (let i = 0; i < drafts.length; i++) {
            const weight = Math.max(0, drafts[i].baseMs - drafts[i].minMs) / baseAboveMin;
            durations[i] = Math.round(drafts[i].minMs + remainingTarget * weight);
          }
        } else if (minTotal > 0) {
          for (let i = 0; i < drafts.length; i++) {
            durations[i] = Math.round(drafts[i].minMs + remainingTarget * (drafts[i].minMs / minTotal));
          }
        }
      }
    } else if (minTotal > 0) {
      const shrinkScale = normalizeTargetMs / minTotal;
      for (let i = 0; i < drafts.length; i++) {
        durations[i] = Math.max(1, Math.round(drafts[i].minMs * shrinkScale));
      }
    }

    // Absorb any remaining integer rounding delta so cursor === normalizeTargetMs exactly
    let remainder = normalizeTargetMs - durations.reduce((a, b) => a + b, 0);
    if (remainder > 0) {
      let targetIdx = 0;
      for (let i = 1; i < durations.length; i++) {
        if (durations[i] >= durations[targetIdx]) {
          targetIdx = i;
        }
      }
      durations[targetIdx] += remainder;
    } else {
      while (remainder < 0) {
        let bestIdx = -1;
        let bestSlack = 0;
        for (let i = 0; i < durations.length; i++) {
          const floor = normalizeTargetMs >= minTotal ? drafts[i].minMs : 1;
          const slack = durations[i] - floor;
          if (slack > bestSlack) {
            bestSlack = slack;
            bestIdx = i;
          }
        }
        if (bestIdx < 0 || bestSlack <= 0) break;
        const step = Math.min(bestSlack, -remainder);
        durations[bestIdx] -= step;
        remainder += step;
      }
    }
  }

  const segments: CueSegment[] = [];
  let cursor = 0;
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    const startMs = cursor;
    const endMs = cursor + durations[i];
    cursor = endMs;

    if (d.type === 'intro') {
      segments.push({ type: 'intro', startMs, endMs });
    } else if (d.type === 'outro') {
      segments.push({ type: 'outro', startMs, endMs });
    } else if (d.type === 'stop') {
      segments.push({
        type: 'stop',
        stopIndex: d.stopIndex!,
        stopId: d.stopId!,
        startMs,
        endMs,
      });
    } else {
      segments.push({
        type: 'leg',
        legIndex: d.legIndex!,
        legId: d.legId!,
        startMs,
        endMs,
      });
    }
  }

  return {
    segments,
    totalDurationMs: Math.max(1000, cursor),
  };
}
