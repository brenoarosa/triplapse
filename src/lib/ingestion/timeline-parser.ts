import { isValidGeoPoint } from '@/lib/geo/math';
import type {
  NormalizedTimeline,
  TimelineActivity,
  TimelinePathPoint,
  TimelineVisit,
} from '@/types/timeline';
import type { GeoPoint, TransportMode } from '@/types/trip';

/**
 * Parse Google Maps coordinate strings across Android & iOS formats:
 *   - Android: "35.6595°, 139.7004°" or "-23.5615°, -46.6559°"
 *   - iOS:     "geo:35.6595,139.7004"
 *   - Object:  { latLng: "..." } or { latitudeE7, longitudeE7 }
 */
export function parseGoogleLatLng(input: unknown): GeoPoint | null {
  if (!input) return null;

  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    if (typeof obj.latLng === 'string') {
      return parseGoogleLatLng(obj.latLng);
    }
    if (typeof obj.latitudeE7 === 'number' && typeof obj.longitudeE7 === 'number') {
      const pt = { lat: obj.latitudeE7 / 1e7, lng: obj.longitudeE7 / 1e7 };
      return isValidGeoPoint(pt) ? pt : null;
    }
    if (typeof obj.lat === 'number' && typeof obj.lng === 'number') {
      return isValidGeoPoint({ lat: obj.lat, lng: obj.lng }) ? { lat: obj.lat, lng: obj.lng } : null;
    }
    return null;
  }

  if (typeof input !== 'string') return null;

  const trimmed = input.trim();
  const geoMatch = trimmed.match(/^geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i);
  if (geoMatch) {
    const pt = { lat: parseFloat(geoMatch[1]), lng: parseFloat(geoMatch[2]) };
    return isValidGeoPoint(pt) ? pt : null;
  }

  const degMatch = trimmed.match(/(-?\d+(?:\.\d+)?)\s*°?\s*,\s*(-?\d+(?:\.\d+)?)\s*°?/);
  if (degMatch) {
    const pt = { lat: parseFloat(degMatch[1]), lng: parseFloat(degMatch[2]) };
    return isValidGeoPoint(pt) ? pt : null;
  }

  return null;
}

export function mapGoogleActivityToTransport(rawType: string | undefined): TransportMode {
  const upper = (rawType ?? '').toUpperCase();
  if (upper.includes('FLY')) return 'flight';
  if (upper.includes('TRAIN') || upper.includes('SUBWAY') || upper.includes('RAIL') || upper.includes('TRAM')) {
    return 'train';
  }
  if (upper.includes('FERRY') || upper.includes('BOAT') || upper.includes('SAIL')) return 'ferry';
  if (upper.includes('BUS')) return 'bus';
  if (upper.includes('WALK') || upper.includes('RUN') || upper.includes('HIK') || upper.includes('CYCL')) {
    return 'walk';
  }
  return 'car';
}

function parseIsoMs(val: unknown): number | null {
  if (typeof val !== 'string') return null;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? ms : null;
}

function parseNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = parseFloat(val);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

/**
 * Parse both Android (`{ semanticSegments: [...], userLocationProfile: ... }`)
 * and iOS (`[ { startTime, endTime, visit/activity/timelinePath }, ... ]`)
 * Google Maps Timeline JSON exports into a unified `NormalizedTimeline`.
 */
export function parseGoogleTimelineJson(raw: unknown): NormalizedTimeline {
  const isIosArray = Array.isArray(raw);
  const rootObj = !isIosArray && raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const segments: unknown[] = isIosArray
    ? raw
    : Array.isArray(rootObj?.semanticSegments)
      ? (rootObj.semanticSegments as unknown[])
      : [];

  if (!isIosArray && !Array.isArray(rootObj?.semanticSegments)) {
    throw new Error(
      'Unrecognized Google Maps Timeline JSON format. Expected Android `semanticSegments` object or iOS timeline array.'
    );
  }

  const format: 'android' | 'ios' = isIosArray ? 'ios' : 'android';
  const visits: TimelineVisit[] = [];
  const activities: TimelineActivity[] = [];
  const pathPoints: TimelinePathPoint[] = [];

  // Parse declared home from Android userLocationProfile if present
  let declaredHome: GeoPoint | undefined;
  const profile = rootObj?.userLocationProfile as Record<string, unknown> | undefined;
  if (profile && Array.isArray(profile.frequentPlaces)) {
    for (const fp of profile.frequentPlaces as Array<Record<string, unknown>>) {
      if (String(fp.label ?? '').toUpperCase() === 'HOME') {
        const pt = parseGoogleLatLng(fp.placeLocation);
        if (pt) {
          declaredHome = pt;
          break;
        }
      }
    }
  }

  for (const entry of segments) {
    if (!entry || typeof entry !== 'object') continue;
    const seg = entry as Record<string, unknown>;
    const startMs = parseIsoMs(seg.startTime);
    const endMs = parseIsoMs(seg.endTime);

    // 1. Visit segment
    if (seg.visit && typeof seg.visit === 'object' && startMs !== null && endMs !== null) {
      const visit = seg.visit as Record<string, unknown>;
      const top = (visit.topCandidate ?? {}) as Record<string, unknown>;
      const loc = parseGoogleLatLng(top.placeLocation);
      if (loc) {
        visits.push({
          startMs,
          endMs,
          location: loc,
          semanticType: typeof top.semanticType === 'string' ? top.semanticType : undefined,
          placeId:
            typeof top.placeId === 'string'
              ? top.placeId
              : typeof top.placeID === 'string'
                ? top.placeID
                : undefined,
          probability: parseNum(top.probability ?? visit.probability, 0.8),
        });
      }
    }

    // 2. Activity segment
    if (seg.activity && typeof seg.activity === 'object' && startMs !== null && endMs !== null) {
      const act = seg.activity as Record<string, unknown>;
      const startPt = parseGoogleLatLng(act.start);
      const endPt = parseGoogleLatLng(act.end);
      const top = (act.topCandidate ?? {}) as Record<string, unknown>;
      const rawType = typeof top.type === 'string' ? top.type : 'UNKNOWN';
      if (startPt && endPt) {
        activities.push({
          startMs,
          endMs,
          start: startPt,
          end: endPt,
          distanceMeters: parseNum(act.distanceMeters, 0),
          rawActivityType: rawType,
          transportMode: mapGoogleActivityToTransport(rawType),
          probability: parseNum(top.probability, 0.8),
        });
      }
    }

    // 3. TimelinePath points (Android has `time` ISO string; iOS has `durationMinutesOffsetFromStartTime`)
    if (Array.isArray(seg.timelinePath)) {
      for (const rawPt of seg.timelinePath as Array<Record<string, unknown>>) {
        if (!rawPt || typeof rawPt !== 'object') continue;
        const loc = parseGoogleLatLng(rawPt.point);
        if (!loc) continue;

        let ptTimeMs = parseIsoMs(rawPt.time);
        if (ptTimeMs === null && startMs !== null && rawPt.durationMinutesOffsetFromStartTime !== undefined) {
          const offsetMin = parseNum(rawPt.durationMinutesOffsetFromStartTime, NaN);
          if (Number.isFinite(offsetMin)) {
            ptTimeMs = startMs + offsetMin * 60_000;
          }
        }
        if (ptTimeMs !== null) {
          pathPoints.push({ timeMs: ptTimeMs, location: loc });
        }
      }
    }
  }

  visits.sort((a, b) => a.startMs - b.startMs);
  activities.sort((a, b) => a.startMs - b.startMs);
  pathPoints.sort((a, b) => a.timeMs - b.timeMs);

  const allTimes = [
    ...visits.flatMap((v) => [v.startMs, v.endMs]),
    ...activities.flatMap((a) => [a.startMs, a.endMs]),
    ...pathPoints.map((p) => p.timeMs),
  ];
  const minTimeMs = allTimes.length > 0 ? Math.min(...allTimes) : 0;
  const maxTimeMs = allTimes.length > 0 ? Math.max(...allTimes) : 0;

  return {
    format,
    visits,
    activities,
    pathPoints,
    declaredHome,
    minTimeMs,
    maxTimeMs,
  };
}

/**
 * Slice a multi-year NormalizedTimeline down to a single trip window (with optional padding).
 */
export function sliceTimeline(
  timeline: NormalizedTimeline,
  startMs: number,
  endMs: number,
  padMs = 6 * 3600_000
): NormalizedTimeline {
  const winStart = startMs - padMs;
  const winEnd = endMs + padMs;

  const visits = timeline.visits.filter((v) => v.endMs >= winStart && v.startMs <= winEnd);
  const activities = timeline.activities.filter((a) => a.endMs >= winStart && a.startMs <= winEnd);
  const pathPoints = timeline.pathPoints.filter((p) => p.timeMs >= winStart && p.timeMs <= winEnd);

  return {
    ...timeline,
    visits,
    activities,
    pathPoints,
    minTimeMs: startMs,
    maxTimeMs: endMs,
  };
}
