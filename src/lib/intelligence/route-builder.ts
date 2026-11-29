import { greatCircle, lineString, point, simplify } from '@turf/turf';
import { haversineKm, polylineLengthKm } from '@/lib/geo/math';
import type { NormalizedTimeline } from '@/types/timeline';
import type { GeoPoint, RouteLeg, TransportMode, TripStop } from '@/types/trip';

/**
 * Generate a smooth 64-point geodesic arc between two coordinates.
 */
export function buildGeodesicArc(from: GeoPoint, to: GeoPoint, steps = 64): GeoPoint[] {
  const distKm = haversineKm(from, to);
  if (distKm < 0.2) {
    return [from, to];
  }

  try {
    const gc = greatCircle(point([from.lng, from.lat]), point([to.lng, to.lat]), {
      npoints: steps,
    });
    const geom = gc.geometry;
    const coords =
      geom.type === 'LineString'
        ? geom.coordinates
        : geom.type === 'MultiLineString'
          ? geom.coordinates.flat()
          : [];

    if (coords.length >= 2) {
      return coords.map(([lng, lat]) => ({ lat, lng }));
    }
  } catch {
    // Fall through to linear interpolation
  }

  const pts: GeoPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push({
      lat: from.lat + (to.lat - from.lat) * t,
      lng: from.lng + (to.lng - from.lng) * t,
    });
  }
  return pts;
}

export function inferTransportModeByDistance(distanceKm: number): TransportMode {
  if (distanceKm > 450) return 'flight';
  if (distanceKm > 120) return 'train';
  if (distanceKm > 5) return 'car';
  return 'walk';
}

function simplifyPath(points: GeoPoint[], maxVertices = 120): GeoPoint[] {
  if (points.length <= 3) return points;
  const distKm = polylineLengthKm(points);
  // Adaptive Douglas-Peucker tolerance in degrees (~0.001 deg ≈ 111m)
  const tolerance = Math.max(0.0005, Math.min(0.05, distKm / 40_000));
  try {
    const ls = lineString(points.map((p) => [p.lng, p.lat]));
    const simplified = simplify(ls, { tolerance, highQuality: true });
    let coords = simplified.geometry.coordinates;
    if (coords.length > maxVertices) {
      const stride = Math.ceil(coords.length / maxVertices);
      coords = coords.filter((_, idx) => idx % stride === 0 || idx === coords.length - 1);
    }
    return coords.map(([lng, lat]) => ({ lat, lng }));
  } catch {
    return points;
  }
}

/**
 * Build animated RouteLegs connecting consecutive stops.
 * Uses simplified Timeline GPS paths + activity transport types when available,
 * falling back to smooth great-circle arcs + distance heuristics.
 */
export function buildRouteLegs(
  stops: TripStop[],
  timeline?: NormalizedTimeline | null,
  preferredModes?: Partial<Record<number, TransportMode>>
): RouteLeg[] {
  const legs: RouteLeg[] = [];

  for (let i = 0; i < stops.length - 1; i++) {
    const fromStop = stops[i];
    const toStop = stops[i + 1];
    const straightDistKm = haversineKm(fromStop.center, toStop.center);

    // Inspect Timeline activities occurring in the transition window between stops
    let inferredMode: TransportMode | null = preferredModes?.[i] ?? null;
    if (!inferredMode && timeline && timeline.activities.length > 0) {
      const winStart = fromStop.endMs - 12 * 3600_000;
      const winEnd = toStop.startMs + 12 * 3600_000;
      const candidateActs = timeline.activities
        .filter((a) => a.startMs >= winStart && a.endMs <= winEnd && a.distanceMeters > 1000)
        .sort((a, b) => b.distanceMeters - a.distanceMeters);

      if (candidateActs.length > 0) {
        inferredMode = candidateActs[0].transportMode;
      }
    }

    const transportMode = inferredMode ?? inferTransportModeByDistance(straightDistKm);

    // Extract Timeline GPS polyline for non-flight terrestrial legs
    let path: GeoPoint[] = [];
    let pathSource: 'timeline-gps' | 'geodesic-arc' = 'geodesic-arc';

    if (timeline && transportMode !== 'flight' && timeline.pathPoints.length > 0) {
      const winStart = fromStop.endMs - 18 * 3600_000;
      const winEnd = toStop.startMs + 18 * 3600_000;
      const rawPts = timeline.pathPoints
        .filter((pt) => pt.timeMs >= winStart && pt.timeMs <= winEnd)
        .map((pt) => pt.location);

      // Only use Timeline GPS track if it meaningfully spans from -> to
      if (rawPts.length >= 2) {
        const startClose = haversineKm(rawPts[0], fromStop.center) < Math.max(40, straightDistKm * 0.4);
        const endClose =
          haversineKm(rawPts[rawPts.length - 1], toStop.center) < Math.max(40, straightDistKm * 0.4);
        if (startClose && endClose) {
          path = simplifyPath([fromStop.center, ...rawPts, toStop.center]);
          pathSource = 'timeline-gps';
        }
      }
    }

    if (path.length < 2) {
      path = buildGeodesicArc(fromStop.center, toStop.center, 64);
      pathSource = 'geodesic-arc';
    }

    const distanceKm = Math.round(polylineLengthKm(path) * 10) / 10;

    legs.push({
      id: `leg-${fromStop.id}-${toStop.id}`,
      fromStopId: fromStop.id,
      toStopId: toStop.id,
      transportMode,
      path,
      pathSource,
      distanceKm,
    });
  }

  return legs;
}
