import { lerpGeo } from '@/lib/geo/math';
import type { NormalizedTimeline, TimelinePathPoint, TimelineVisit } from '@/types/timeline';
import type { GeoPoint, LocationSource, PhotoAsset } from '@/types/trip';

export interface TimestampMatchResult {
  location: GeoPoint;
  source: LocationSource;
  confidence: number;
}

function findEnclosingVisit(visits: TimelineVisit[], tsMs: number): TimelineVisit | null {
  let lo = 0;
  let hi = visits.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = visits[mid];
    if (tsMs < v.startMs) {
      hi = mid - 1;
    } else if (tsMs > v.endMs) {
      lo = mid + 1;
    } else {
      return v;
    }
  }
  return null;
}

function interpolateOnPath(
  points: TimelinePathPoint[],
  tsMs: number,
  maxGapMs: number
): GeoPoint | null {
  if (points.length === 0) return null;

  // Binary search for largest index with points[idx].timeMs <= tsMs
  let lo = 0;
  let hi = points.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].timeMs <= tsMs) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (idx < 0 || idx >= points.length - 1) return null;
  const p0 = points[idx];
  const p1 = points[idx + 1];
  const span = p1.timeMs - p0.timeMs;
  if (span <= 0 || span > maxGapMs) return null;

  const t = (tsMs - p0.timeMs) / span;
  return lerpGeo(p0.location, p1.location, t);
}

function findNearestTimelineLocation(
  timeline: NormalizedTimeline,
  tsMs: number,
  maxDeltaMs: number
): GeoPoint | null {
  let bestDelta = maxDeltaMs + 1;
  let bestLoc: GeoPoint | null = null;

  for (const v of timeline.visits) {
    const delta =
      tsMs < v.startMs ? v.startMs - tsMs : tsMs > v.endMs ? tsMs - v.endMs : 0;
    if (delta < bestDelta) {
      bestDelta = delta;
      bestLoc = v.location;
    }
  }

  for (const pt of timeline.pathPoints) {
    const delta = Math.abs(tsMs - pt.timeMs);
    if (delta < bestDelta) {
      bestDelta = delta;
      bestLoc = pt.location;
    }
  }

  return bestDelta <= maxDeltaMs ? bestLoc : null;
}

/**
 * Match a single capture timestamp against a NormalizedTimeline:
 *  1. Exact Visit Match (visit.startMs <= ts <= visit.endMs) -> confidence 0.95
 *  2. Linear Path Interpolation (within 45 min between consecutive path points) -> confidence 0.85
 *  3. Soft Nearest Proximity (within ±3 hours) -> confidence 0.55
 */
export function matchTimestampToTimeline(
  timeline: NormalizedTimeline,
  takenAtMs: number,
  options?: {
    maxInterpolationGapMin?: number;
    maxNearestGapHours?: number;
  }
): TimestampMatchResult | null {
  const visit = findEnclosingVisit(timeline.visits, takenAtMs);
  if (visit) {
    return {
      location: visit.location,
      source: 'timeline-exact',
      confidence: 0.95,
    };
  }

  const maxInterpMs = (options?.maxInterpolationGapMin ?? 45) * 60_000;
  const interp = interpolateOnPath(timeline.pathPoints, takenAtMs, maxInterpMs);
  if (interp) {
    return {
      location: interp,
      source: 'timeline-interpolated',
      confidence: 0.85,
    };
  }

  const maxNearestMs = (options?.maxNearestGapHours ?? 3) * 3600_000;
  const nearest = findNearestTimelineLocation(timeline, takenAtMs, maxNearestMs);
  if (nearest) {
    return {
      location: nearest,
      source: 'timeline-nearest',
      confidence: 0.55,
    };
  }

  return null;
}

/**
 * Enrich photos lacking GPS coordinates by matching their `takenAtMs` against a `NormalizedTimeline`.
 */
export function enrichPhotosWithTimeline(
  photos: PhotoAsset[],
  timeline: NormalizedTimeline
): PhotoAsset[] {
  return photos.map((photo) => {
    if (photo.location || photo.takenAtMs === null) {
      return photo;
    }
    const match = matchTimestampToTimeline(timeline, photo.takenAtMs);
    if (!match) return photo;
    return {
      ...photo,
      location: match.location,
      locationSource: match.source,
      locationConfidence: match.confidence,
    };
  });
}
