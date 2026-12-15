import { computeBoundsDiagonalKm, haversineKm, medianGeoPoint } from '@/lib/geo/math';
import { dateIsoToLocalRangeMs } from '@/lib/ingestion/quick-itinerary';
import { parseIsoDateToUtcMs } from '@/lib/utils/trip-format';
import type { GeoPoint, PhotoAsset, TripStop } from '@/types/trip';
import { curateStopPhotos } from './photo-curator';

export interface StopClusterInput {
  photos: PhotoAsset[];
  overrideRadiusKm?: number;
}

interface RawCluster {
  points: GeoPoint[];
  photos: PhotoAsset[];
  startMs: number;
  endMs: number;
  centroid: GeoPoint;
}

/**
 * Choose an adaptive clustering radius based on the overall trip footprint:
 *  - Multi-city / international (> 100 km diagonal): 18 km (groups each city cleanly)
 *  - Regional (20..100 km): 3.5 km
 *  - Single-city neighborhood trip (<= 20 km): scaled smoothly (0.6..1.8 km) so
 *    adjacent landmarks on the same beach/peninsula stay grouped cleanly
 */
export function computeAdaptiveClusterRadiusKm(points: GeoPoint[]): number {
  const diagKm = computeBoundsDiagonalKm(points);
  if (diagKm > 100) return 18;
  if (diagKm > 20) return 3.5;
  return Math.max(0.6, Math.min(1.8, diagKm * 0.22));
}

/**
 * Group chronologically ordered geotagged photos into ordered itinerary stops.
 * Preserves chronology so returning to an origin city creates a separate final stop
 * rather than scrambling order. Photos lacking GPS are returned in `unplacedPhotoIds`.
 */
export function clusterIntoStops(input: StopClusterInput): {
  stops: TripStop[];
  unplacedPhotoIds: string[];
} {
  const locatedPhotos = input.photos
    .filter((p): p is PhotoAsset & { location: GeoPoint } => p.location !== null)
    .sort((a, b) => (a.takenAtMs ?? 0) - (b.takenAtMs ?? 0));

  const unplacedPhotoIds = input.photos
    .filter((p) => p.location === null)
    .map((p) => p.id);

  if (locatedPhotos.length === 0) {
    return { stops: [], unplacedPhotoIds };
  }

  const allPoints = locatedPhotos.map((p) => p.location);
  const radiusKm = input.overrideRadiusKm ?? computeAdaptiveClusterRadiusKm(allPoints);

  const clusters: RawCluster[] = [];

  for (let i = 0; i < locatedPhotos.length; i++) {
    const photo = locatedPhotos[i];
    const timeMs = photo.takenAtMs ?? i * 1000;
    const active = clusters[clusters.length - 1];

    if (active && haversineKm(active.centroid, photo.location) <= radiusKm) {
      active.points.push(photo.location);
      active.photos.push(photo);
      active.startMs = Math.min(active.startMs, timeMs);
      active.endMs = Math.max(active.endMs, timeMs);
      active.centroid = medianGeoPoint(active.points);
    } else {
      clusters.push({
        points: [photo.location],
        photos: [photo],
        startMs: timeMs,
        endMs: timeMs,
        centroid: { ...photo.location },
      });
    }
  }

  const stops: TripStop[] = clusters.map((cluster, idx) => {
    const curation = curateStopPhotos(cluster.photos, cluster.endMs - cluster.startMs);
    const datedTimes = cluster.photos
      .map((p) => p.takenAtMs)
      .filter((ms): ms is number => ms !== null);

    let startDateIso: string | undefined;
    let endDateIso: string | undefined;
    let startMs = cluster.startMs;
    let endMs = cluster.endMs;

    if (datedTimes.length > 0) {
      const minTakenAt = Math.min(...datedTimes);
      const maxTakenAt = Math.max(...datedTimes);
      const approxOffsetHours = Math.max(
        -12,
        Math.min(14, Math.round(cluster.centroid.lng / 15))
      );
      const offsetMs = approxOffsetHours * 3600_000;
      startDateIso = new Date(minTakenAt + offsetMs).toISOString().slice(0, 10);
      endDateIso = new Date(maxTakenAt + offsetMs).toISOString().slice(0, 10);
      if (endDateIso < startDateIso) endDateIso = startDateIso;
      startMs = parseIsoDateToUtcMs(startDateIso, 9);
      endMs = parseIsoDateToUtcMs(endDateIso, 18);
    }

    return {
      id: `stop-${idx + 1}`,
      order: idx,
      name: `Stop ${idx + 1}`,
      center: cluster.centroid,
      startMs,
      endMs,
      ...(startDateIso ? { startDateIso } : {}),
      ...(endDateIso ? { endDateIso } : {}),
      allPhotoIds: cluster.photos.map((p) => p.id),
      featuredPhotoIds: curation.featuredPhotoIds,
      collageLayout: curation.recommendedLayout,
    };
  });

  return { stops, unplacedPhotoIds };
}

/**
 * Bucket photos that have timestamps (but no GPS) into manually defined stops using each
 * stop's local date range. Photos without timestamps or outside all date bounds stay in
 * `unplacedPhotoIds` for one-click assignment in the Studio.
 */
export function bucketPhotosIntoStopsByDate(
  stops: TripStop[],
  photos: PhotoAsset[]
): { stops: TripStop[]; unplacedPhotoIds: string[] } {
  const assignedPhotoIds = new Set<string>();
  const stopPhotoMap = new Map<string, PhotoAsset[]>();
  for (const s of stops) {
    stopPhotoMap.set(s.id, []);
  }

  const sortedPhotos = [...photos].sort((a, b) => (a.takenAtMs ?? 0) - (b.takenAtMs ?? 0));

  const stopRanges = stops.map((stop) => ({
    stop,
    matchRange:
      stop.startDateIso && stop.endDateIso
        ? dateIsoToLocalRangeMs(stop.startDateIso, stop.endDateIso, stop.center.lng)
        : { startMs: stop.startMs, endMs: stop.endMs },
  }));

  for (const photo of sortedPhotos) {
    if (photo.takenAtMs === null) continue;
    let bestStop: TripStop | null = null;
    let bestDist = Infinity;

    for (const { stop, matchRange } of stopRanges) {
      if (photo.takenAtMs >= matchRange.startMs && photo.takenAtMs <= matchRange.endMs) {
        bestStop = stop;
        bestDist = 0;
        break;
      }
      const dist =
        photo.takenAtMs < matchRange.startMs
          ? matchRange.startMs - photo.takenAtMs
          : photo.takenAtMs - matchRange.endMs;
      if (dist <= 18 * 3600_000 && dist < bestDist) {
        bestDist = dist;
        bestStop = stop;
      }
    }

    if (bestStop) {
      stopPhotoMap.get(bestStop.id)?.push(photo);
      assignedPhotoIds.add(photo.id);
    }
  }

  const updatedStops: TripStop[] = stops.map((stop) => {
    const stopPhotos = stopPhotoMap.get(stop.id) ?? [];
    const curation = curateStopPhotos(stopPhotos, stop.endMs - stop.startMs);
    return {
      ...stop,
      allPhotoIds: stopPhotos.map((p) => p.id),
      featuredPhotoIds: curation.featuredPhotoIds,
      collageLayout: curation.recommendedLayout,
    };
  });

  const unplacedPhotoIds = photos
    .filter((p) => !assignedPhotoIds.has(p.id))
    .map((p) => p.id);

  return { stops: updatedStops, unplacedPhotoIds };
}
