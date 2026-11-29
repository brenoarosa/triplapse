import { haversineKm, medianGeoPoint } from '@/lib/geo/math';
import type { DetectedTrip, NormalizedTimeline, TimelineVisit } from '@/types/timeline';
import type { GeoPoint } from '@/types/trip';

/**
 * Estimate the user's home location from a NormalizedTimeline:
 *  1. Prefer `declaredHome` (Android `userLocationProfile.frequentPlaces[label=HOME]`).
 *  2. Otherwise check visits tagged `INFERRED_HOME` or `HOME`.
 *  3. Fallback: spatial 0.1° grid bin with the highest cumulative dwell duration.
 */
export function estimateHomeLocation(timeline: NormalizedTimeline): GeoPoint | null {
  if (timeline.declaredHome) {
    return timeline.declaredHome;
  }

  const taggedHomes = timeline.visits.filter((v) =>
    (v.semanticType ?? '').toUpperCase().includes('HOME')
  );
  if (taggedHomes.length > 0) {
    return medianGeoPoint(taggedHomes.map((v) => v.location));
  }

  if (timeline.visits.length === 0) return null;

  const bins = new Map<string, { durationMs: number; points: GeoPoint[] }>();
  for (const visit of timeline.visits) {
    const dur = Math.max(0, visit.endMs - visit.startMs);
    const key = `${Math.round(visit.location.lat * 10)},${Math.round(visit.location.lng * 10)}`;
    const bucket = bins.get(key) ?? { durationMs: 0, points: [] };
    bucket.durationMs += dur;
    bucket.points.push(visit.location);
    bins.set(key, bucket);
  }

  let best: { durationMs: number; points: GeoPoint[] } | null = null;
  for (const bucket of bins.values()) {
    if (!best || bucket.durationMs > best.durationMs) {
      best = bucket;
    }
  }
  return best ? medianGeoPoint(best.points) : null;
}

function formatTripDateSpan(startMs: number, endMs: number): string {
  const fmt = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const s = fmt.format(new Date(startMs));
  const e = fmt.format(new Date(endMs));
  return s === e ? s : `${s} – ${e}`;
}

/**
 * Auto-detect distinct trips away from home in a NormalizedTimeline.
 * Excursions are contiguous visits > `minHomeDistanceKm` from home separated by < `maxGapHours`.
 */
export function detectTripsFromTimeline(
  timeline: NormalizedTimeline,
  options?: {
    minHomeDistanceKm?: number;
    maxGapHours?: number;
    minVisits?: number;
  }
): DetectedTrip[] {
  const minHomeDistanceKm = options?.minHomeDistanceKm ?? 50;
  const maxGapMs = (options?.maxGapHours ?? 48) * 3600_000;
  const minVisits = options?.minVisits ?? 2;

  const home = estimateHomeLocation(timeline);
  if (!home || timeline.visits.length === 0) return [];

  const awayVisits = timeline.visits.filter(
    (v) =>
      !(v.semanticType ?? '').toUpperCase().includes('HOME') &&
      !(v.semanticType ?? '').toUpperCase().includes('WORK') &&
      haversineKm(home, v.location) > minHomeDistanceKm
  );

  if (awayVisits.length === 0) return [];

  // Group chronologically contiguous away visits; also split if a home visit occurred in between
  const groups: TimelineVisit[][] = [];
  let current: TimelineVisit[] = [awayVisits[0]];

  const homeVisits = timeline.visits.filter((v) => haversineKm(home, v.location) <= minHomeDistanceKm);

  for (let i = 1; i < awayVisits.length; i++) {
    const prev = current[current.length - 1];
    const next = awayVisits[i];
    const gap = next.startMs - prev.endMs;

    const returnedHomeBetween = homeVisits.some(
      (hv) => hv.startMs >= prev.endMs && hv.endMs <= next.startMs
    );

    if (gap > maxGapMs || returnedHomeBetween) {
      groups.push(current);
      current = [next];
    } else {
      current.push(next);
    }
  }
  groups.push(current);

  const detected: DetectedTrip[] = [];
  for (let idx = 0; idx < groups.length; idx++) {
    const group = groups[idx];
    if (group.length < minVisits) continue;

    const startMs = group[0].startMs;
    const endMs = group[group.length - 1].endMs;
    const dayCount = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);

    let maxDist = 0;
    let farthest = group[0].location;
    let travelKm = 0;
    for (let i = 0; i < group.length; i++) {
      const dHome = haversineKm(home, group[i].location);
      if (dHome > maxDist) {
        maxDist = dHome;
        farthest = group[i].location;
      }
      if (i > 0) {
        travelKm += haversineKm(group[i - 1].location, group[i].location);
      }
    }

    detected.push({
      id: `detected-${idx + 1}-${new Date(startMs).toISOString().slice(0, 10)}`,
      startMs,
      endMs,
      dayCount,
      visitCount: group.length,
      maxDistanceFromHomeKm: Math.round(maxDist),
      estimatedTravelKm: Math.round(travelKm),
      center: medianGeoPoint(group.map((v) => v.location)),
      farthestPoint: farthest,
      label: formatTripDateSpan(startMs, endMs),
    });
  }

  // Sort most recent first for intuitive UI selection
  detected.sort((a, b) => b.startMs - a.startMs);
  return detected;
}
