import { computeBoundsDiagonalKm, haversineKm, medianGeoPoint } from '@/lib/geo/math';
import type { TimelineVisit } from '@/types/timeline';
import type { GeoPoint, PhotoAsset, TripStop } from '@/types/trip';
import { curateStopPhotos } from './photo-curator';

export interface StopClusterInput {
  photos: PhotoAsset[];
  visits?: TimelineVisit[];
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
 * Group chronologically ordered geotagged photos (and optional Timeline visits) into
 * ordered itinerary stops. Preserves chronology so returning to an origin city creates
 * a separate final stop rather than scrambling order.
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

  // Build chronological evidence items: prefer photos, supplement with timeline visits if no photos
  type Evidence = { timeMs: number; location: GeoPoint; photo?: PhotoAsset };
  const evidence: Evidence[] = locatedPhotos.map((p, idx) => ({
    timeMs: p.takenAtMs ?? idx * 1000,
    location: p.location,
    photo: p,
  }));

  if (evidence.length === 0 && input.visits && input.visits.length > 0) {
    for (const v of input.visits) {
      evidence.push({ timeMs: v.startMs, location: v.location });
    }
  }

  if (evidence.length === 0) {
    return { stops: [], unplacedPhotoIds };
  }

  const allPoints = evidence.map((e) => e.location);
  const radiusKm = input.overrideRadiusKm ?? computeAdaptiveClusterRadiusKm(allPoints);

  const clusters: RawCluster[] = [];

  for (const item of evidence) {
    const active = clusters[clusters.length - 1];
    if (active && haversineKm(active.centroid, item.location) <= radiusKm) {
      active.points.push(item.location);
      if (item.photo) active.photos.push(item.photo);
      active.startMs = Math.min(active.startMs, item.timeMs);
      active.endMs = Math.max(active.endMs, item.timeMs);
      active.centroid = medianGeoPoint(active.points);
    } else {
      clusters.push({
        points: [item.location],
        photos: item.photo ? [item.photo] : [],
        startMs: item.timeMs,
        endMs: item.timeMs,
        centroid: { ...item.location },
      });
    }
  }

  // Also absorb matching Timeline visit end times into overlapping clusters so date spans reflect overnight stays
  if (input.visits && input.visits.length > 0) {
    for (const cluster of clusters) {
      for (const v of input.visits) {
        if (
          haversineKm(cluster.centroid, v.location) <= radiusKm &&
          v.endMs >= cluster.startMs - 18 * 3600_000 &&
          v.startMs <= cluster.endMs + 18 * 3600_000
        ) {
          cluster.startMs = Math.min(cluster.startMs, v.startMs);
          cluster.endMs = Math.max(cluster.endMs, v.endMs);
        }
      }
    }
  }

  const stops: TripStop[] = clusters.map((cluster, idx) => {
    const curation = curateStopPhotos(cluster.photos, cluster.endMs - cluster.startMs);
    return {
      id: `stop-${idx + 1}`,
      order: idx,
      name: `Stop ${idx + 1}`,
      center: cluster.centroid,
      startMs: cluster.startMs,
      endMs: cluster.endMs,
      allPhotoIds: cluster.photos.map((p) => p.id),
      featuredPhotoIds: curation.featuredPhotoIds,
      collageLayout: curation.recommendedLayout,
    };
  });

  return { stops, unplacedPhotoIds };
}

/**
 * Bucket photos that have timestamps (but no GPS) into pre-defined stops using each stop's date range.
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

  for (const photo of sortedPhotos) {
    if (photo.takenAtMs === null) continue;
    // Allow generous ±12h margin for timezone differences between local EXIF and UTC date bounds
    let bestStop: TripStop | null = null;
    let bestDist = Infinity;

    for (const stop of stops) {
      if (photo.takenAtMs >= stop.startMs && photo.takenAtMs <= stop.endMs) {
        bestStop = stop;
        bestDist = 0;
        break;
      }
      const dist =
        photo.takenAtMs < stop.startMs
          ? stop.startMs - photo.takenAtMs
          : photo.takenAtMs - stop.endMs;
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
