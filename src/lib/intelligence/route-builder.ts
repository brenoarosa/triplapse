import { greatCircle, point } from '@turf/turf';
import { haversineKm, polylineLengthKm } from '@/lib/geo/math';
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

/**
 * Build animated RouteLegs connecting consecutive stops using smooth great-circle
 * arcs and distance-based transport inference (overridable per leg).
 */
export function buildRouteLegs(
  stops: TripStop[],
  preferredModes?: Partial<Record<number, TransportMode>>
): RouteLeg[] {
  const legs: RouteLeg[] = [];

  for (let i = 0; i < stops.length - 1; i++) {
    const fromStop = stops[i];
    const toStop = stops[i + 1];
    const straightDistKm = haversineKm(fromStop.center, toStop.center);
    const transportMode = preferredModes?.[i] ?? inferTransportModeByDistance(straightDistKm);
    const path = buildGeodesicArc(fromStop.center, toStop.center, 64);
    const distanceKm = Math.round(polylineLengthKm(path) * 10) / 10;

    legs.push({
      id: `leg-${fromStop.id}-${toStop.id}`,
      fromStopId: fromStop.id,
      toStopId: toStop.id,
      transportMode,
      path,
      pathSource: 'geodesic-arc',
      distanceKm,
    });
  }

  return legs;
}
