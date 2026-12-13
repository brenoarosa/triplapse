import { getVisualLegPath } from '@/lib/geo/curve';
import { computeBounds, computeBoundsDiagonalKm, samplePolyline } from '@/lib/geo/math';
import { DEFAULT_LOCALE, getIntlLocale, type Locale } from '@/lib/i18n';
import {
  countUniqueStops,
  getStopDateRangeIso,
  parseIsoDateToUtcMs,
} from '@/lib/utils/trip-format';
import type { FrameState, RenderSchedule, RevealedLegState } from '@/types/render';
import type { AspectRatio, GeoPoint, TripProject, TripStop } from '@/types/trip';
import { clamp01, easeInOutCubic, easeOutCubic, lerp } from './easing';

function computeStopZoom(stop: TripStop, overallDiagKm: number): number {
  if (typeof stop.customZoom === 'number') return stop.customZoom;
  // Slightly wider regional framing for photo-free departure/layover/return stops
  if (stop.featuredPhotoIds.length === 0) {
    if (overallDiagKm > 1500) return 7.8;
    if (overallDiagKm > 200) return 9.2;
    return 11.5;
  }
  if (overallDiagKm > 1500) return 9.6;
  if (overallDiagKm > 200) return 10.8;
  if (overallDiagKm > 30) return 12.0;
  return 13.8;
}

/**
 * Shift camera center slightly north ONLY when a stop displays a photo collage, so the
 * stop pin rests cleanly below the collage while photo-free Home/Origin stops stay centered.
 */
function frameStopCenter(stop: TripStop, zoom: number, aspectRatio: AspectRatio): [number, number] {
  if (stop.featuredPhotoIds.length === 0) {
    return [stop.center.lng, stop.center.lat];
  }
  const latSpanDeg = 180 / Math.pow(2, zoom);
  const northShift = aspectRatio === '9:16' ? latSpanDeg * 0.22 : latSpanDeg * 0.12;
  return [stop.center.lng, Math.min(82, stop.center.lat + northShift)];
}

function computeOverviewCamera(
  project: TripProject
): { center: [number, number]; zoom: number } {
  const pts: GeoPoint[] = [
    ...project.stops.map((s) => s.center),
    ...project.legs.flatMap((l) => l.path),
  ];
  if (pts.length === 0) return { center: [0, 20], zoom: 2 };
  const bounds = computeBounds(pts);
  const latDelta = Math.max(0.08, bounds.maxLat - bounds.minLat);
  const lngDelta = Math.max(0.08, bounds.maxLng - bounds.minLng);

  const aspectFactor =
    project.settings.aspectRatio === '9:16'
      ? 1.35
      : project.settings.aspectRatio === '1:1'
        ? 1.1
        : 0.95;

  const latZoom = Math.log2(140 / (latDelta * aspectFactor));
  const lngZoom = Math.log2((project.settings.aspectRatio === '9:16' ? 140 : 250) / lngDelta);
  const zoom = Math.max(2.2, Math.min(12.5, Math.min(latZoom, lngZoom) - 0.55));
  return {
    center: [bounds.center.lng, bounds.center.lat],
    zoom,
  };
}

function getCanonicalStopUtcBounds(
  stop: Pick<TripStop, 'startMs' | 'endMs' | 'startDateIso' | 'endDateIso'>
): { startMs: number; endMs: number } {
  const { startDateIso, endDateIso } = getStopDateRangeIso(stop);
  const startMs = parseIsoDateToUtcMs(startDateIso, 9);
  const endMs = parseIsoDateToUtcMs(endDateIso, 18);
  const fallbackNow = Date.now();
  return {
    startMs: Number.isFinite(startMs)
      ? startMs
      : Number.isFinite(stop.startMs)
        ? stop.startMs
        : fallbackNow,
    endMs: Number.isFinite(endMs)
      ? endMs
      : Number.isFinite(stop.endMs)
        ? stop.endMs
        : fallbackNow,
  };
}

function formatStopDateRange(
  stop: Pick<TripStop, 'startMs' | 'endMs' | 'startDateIso' | 'endDateIso'>,
  locale: Locale
): string {
  const { startDateIso, endDateIso } = getStopDateRangeIso(stop);
  const startMs = parseIsoDateToUtcMs(startDateIso, 12);
  const endMs = parseIsoDateToUtcMs(endDateIso, 12);
  const fmt = new Intl.DateTimeFormat(getIntlLocale(locale), {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const s = fmt.format(new Date(Number.isFinite(startMs) ? startMs : stop.startMs));
  const e = fmt.format(new Date(Number.isFinite(endMs) ? endMs : stop.endMs));
  return s === e ? s : `${s} – ${e}`;
}

function computeTripStats(project: TripProject) {
  const totalKm = Math.round(
    project.legs.reduce(
      (sum, l) => sum + (Number.isFinite(l.distanceKm) ? Math.max(0, l.distanceKm) : 0),
      0
    )
  );
  // Count unique stops cleanly if user added the same Home city at both start and end
  const stops = countUniqueStops(project.stops);
  const photos = project.photos.length;
  let days = 1;
  if (project.stops.length > 0) {
    const ranges = project.stops.map((s) => getStopDateRangeIso(s));
    let minStartIso = ranges[0].startDateIso;
    let maxEndIso = ranges[0].endDateIso;
    for (let i = 1; i < ranges.length; i++) {
      if (ranges[i].startDateIso < minStartIso) minStartIso = ranges[i].startDateIso;
      if (ranges[i].endDateIso > maxEndIso) maxEndIso = ranges[i].endDateIso;
    }
    const minStart = parseIsoDateToUtcMs(minStartIso, 12);
    const maxEnd = parseIsoDateToUtcMs(maxEndIso, 12);
    if (Number.isFinite(minStart) && Number.isFinite(maxEnd)) {
      days = Math.max(1, Math.round((maxEnd - minStart) / 86_400_000) + 1);
    }
  }
  return { totalKm, days, stops, photos };
}

/**
 * Pure deterministic animation state evaluator.
 * Drives BOTH interactive Studio preview and WebCodecs MP4 frame stepping identically.
 */
export function computeFrameState(
  project: TripProject,
  schedule: RenderSchedule,
  rawTimeMs: number,
  locale: Locale = DEFAULT_LOCALE
): FrameState {
  const totalDurationMs = Number.isFinite(schedule.totalDurationMs)
    ? Math.max(0, schedule.totalDurationMs)
    : 0;
  const safeRawTime = Number.isFinite(rawTimeMs) ? rawTimeMs : 0;
  const timeMs = Math.max(0, Math.min(totalDurationMs, safeRawTime));
  const overallProgress = totalDurationMs > 0 ? timeMs / totalDurationMs : 0;

  if (project.stops.length === 0) {
    const fallbackCreatedAtMs = Number.isFinite(project.createdAtMs)
      ? project.createdAtMs
      : Date.now();
    return {
      timeMs,
      totalDurationMs,
      overallProgress,
      currentDateMs: fallbackCreatedAtMs,
      camera: { center: [139.69, 35.68], zoom: 4, pitch: 35, bearing: 0 },
      revealedLegs: [],
      introOpacity: 1,
      activeStopIndex: -1,
      segmentType: 'intro',
    };
  }

  const allStopPoints = project.stops.map((s) => s.center);
  const overallDiagKm = computeBoundsDiagonalKm(allStopPoints);
  const overview = computeOverviewCamera(project);
  const firstStop = project.stops[0];
  const firstZoom = computeStopZoom(firstStop, overallDiagKm);

  // Locate active CueSegment
  let activeSeg = schedule.segments[schedule.segments.length - 1];
  for (const seg of schedule.segments) {
    if (timeMs >= seg.startMs && timeMs <= seg.endMs) {
      activeSeg = seg;
      break;
    }
  }

  const segDuration = Math.max(1, activeSeg.endMs - activeSeg.startMs);
  const localT = clamp01((timeMs - activeSeg.startMs) / segDuration);

  // 1. INTRO SEGMENT
  if (activeSeg.type === 'intro') {
    const eased = easeInOutCubic(localT);
    const targetCenter = frameStopCenter(firstStop, firstZoom, project.settings.aspectRatio);
    // Fade intro title card cleanly out during the last 30% of intro
    const introOpacity = localT < 0.65 ? 1 : 1 - easeOutCubic((localT - 0.65) / 0.35);

    return {
      timeMs,
      totalDurationMs,
      overallProgress,
      currentDateMs: getCanonicalStopUtcBounds(firstStop).startMs,
      camera: {
        center: [
          lerp(overview.center[0], targetCenter[0], eased),
          lerp(overview.center[1], targetCenter[1], eased),
        ],
        zoom: lerp(overview.zoom, firstZoom, eased),
        pitch: lerp(22, 46, eased),
        bearing: lerp(-10, -4, eased),
      },
      revealedLegs: project.legs.map((l) => ({ legId: l.id, progress: 0 })),
      introOpacity,
      activeStopIndex: 0,
      segmentType: 'intro',
    };
  }

  // 2. STOP COLLAGE SEGMENT
  if (activeSeg.type === 'stop') {
    const stopIdx = activeSeg.stopIndex;
    const stop = project.stops[stopIdx];
    const stopZoom = computeStopZoom(stop, overallDiagKm);
    const framedCenter = frameStopCenter(stop, stopZoom, project.settings.aspectRatio);

    const enterFrac = Math.min(0.22, 420 / segDuration);
    const exitFrac = Math.min(0.18, 320 / segDuration);
    let phase: 'enter' | 'hold' | 'exit' = 'hold';
    let phaseProgress = 1;
    if (localT < enterFrac) {
      phase = 'enter';
      phaseProgress = localT / enterFrac;
    } else if (localT > 1 - exitFrac) {
      phase = 'exit';
      phaseProgress = (localT - (1 - exitFrac)) / exitFrac;
    } else {
      phase = 'hold';
      phaseProgress = (localT - enterFrac) / Math.max(0.01, 1 - enterFrac - exitFrac);
    }

    const revealedLegs: RevealedLegState[] = project.legs.map((l, idx) => ({
      legId: l.id,
      progress: idx < stopIdx ? 1 : 0,
    }));
    const stopBounds = getCanonicalStopUtcBounds(stop);

    return {
      timeMs,
      totalDurationMs,
      overallProgress,
      currentDateMs: Math.round(lerp(stopBounds.startMs, stopBounds.endMs, localT)),
      camera: {
        center: framedCenter,
        zoom: stopZoom + lerp(-0.15, 0.25, localT),
        pitch: lerp(46, 52, localT),
        bearing: lerp(-5, 6, localT),
      },
      revealedLegs,
      activeCollage:
        stop.featuredPhotoIds.length > 0
          ? {
              stopId: stop.id,
              stopName: stop.name,
              region: stop.region,
              dateLabel: formatStopDateRange(stop, locale),
              layout: stop.collageLayout,
              photoIds: stop.featuredPhotoIds,
              phase,
              phaseProgress: clamp01(phaseProgress),
              overallStopProgress: localT,
            }
          : undefined,
      introOpacity: 0,
      activeStopIndex: stopIdx,
      segmentType: 'stop',
    };
  }

  // 3. TRAVEL LEG SEGMENT
  if (activeSeg.type === 'leg') {
    const legIdx = activeSeg.legIndex;
    const leg = project.legs[legIdx];
    const fromStop = project.stops[legIdx];
    const toStop = project.stops[legIdx + 1];

    const eased = easeInOutCubic(localT);
    const visualPath = getVisualLegPath(leg, project.legs);
    const sampled = samplePolyline(visualPath, eased);
    const fromZoom = computeStopZoom(fromStop, overallDiagKm);
    const toZoom = computeStopZoom(toStop, overallDiagKm);

    // Dynamic zoom-out arc at midpoint p=0.5 scaled by leg distance (sweeps out smoothly on long flights)
    const safeDistKm = Number.isFinite(leg.distanceKm) ? Math.max(10, leg.distanceKm) : 10;
    const pullBackLevels = Math.max(0.8, Math.min(5.8, Math.log10(safeDistKm) * 1.35));
    const arcLift = Math.sin(eased * Math.PI);
    const zoom = Math.max(2.0, lerp(fromZoom, toZoom, eased) - arcLift * pullBackLevels);

    // Smoothly transition camera offset from framed start -> centered on route -> framed destination
    const startCam = frameStopCenter(fromStop, fromZoom, project.settings.aspectRatio);
    const endCam = frameStopCenter(toStop, toZoom, project.settings.aspectRatio);
    const routeLng = sampled.point.lng;
    const routeLat = sampled.point.lat;

    // Blend towards exact route center during mid-flight so the moving transport stays dead-center
    const endpointCenterLng = lerp(startCam[0], endCam[0], eased);
    const endpointCenterLat = lerp(startCam[1], endCam[1], eased);
    const center: [number, number] = [
      lerp(endpointCenterLng, routeLng, arcLift * 0.85),
      lerp(endpointCenterLat, routeLat, arcLift * 0.85),
    ];

    const revealedLegs: RevealedLegState[] = project.legs.map((l, idx) => ({
      legId: l.id,
      progress: idx < legIdx ? 1 : idx === legIdx ? eased : 0,
    }));
    const fromBounds = getCanonicalStopUtcBounds(fromStop);
    const toBounds = getCanonicalStopUtcBounds(toStop);

    return {
      timeMs,
      totalDurationMs,
      overallProgress,
      currentDateMs: Math.round(lerp(fromBounds.endMs, toBounds.startMs, eased)),
      camera: {
        center,
        zoom,
        pitch: lerp(48, 36, arcLift),
        bearing: lerp(6, -5, eased),
      },
      revealedLegs,
      activeTransport: {
        mode: leg.transportMode,
        position: [sampled.point.lng, sampled.point.lat],
        bearingDeg: sampled.bearingDeg,
      },
      introOpacity: 0,
      activeStopIndex: legIdx,
      segmentType: 'leg',
      fromStopName: fromStop?.name,
      toStopName: toStop?.name,
      activeLegLabel: fromStop && toStop ? `${fromStop.name} → ${toStop.name}` : undefined,
    };
  }

  // 4. OUTRO OVERVIEW & STATS SEGMENT
  const lastStop = project.stops[project.stops.length - 1];
  const lastZoom = computeStopZoom(lastStop, overallDiagKm);
  const lastCenter = frameStopCenter(lastStop, lastZoom, project.settings.aspectRatio);
  const eased = easeInOutCubic(Math.min(1, localT / 0.55));
  const statsOpacity = localT < 0.12 ? 0 : easeOutCubic((localT - 0.12) / 0.25);
  const revealProgress = easeOutCubic(clamp01((localT - 0.12) / 0.28));

  return {
    timeMs,
    totalDurationMs,
    overallProgress,
    currentDateMs: getCanonicalStopUtcBounds(lastStop).endMs,
    camera: {
      center: [
        lerp(lastCenter[0], overview.center[0], eased),
        lerp(lastCenter[1], overview.center[1], eased),
      ],
      zoom: lerp(lastZoom, overview.zoom, eased),
      pitch: lerp(50, 24, eased),
      bearing: lerp(6, 0, eased),
    },
    revealedLegs: project.legs.map((l) => ({ legId: l.id, progress: 1 })),
    introOpacity: 0,
    outroState: {
      opacity: statsOpacity,
      revealProgress,
      stats: computeTripStats(project),
    },
    activeStopIndex: project.stops.length - 1,
    segmentType: 'outro',
  };
}
