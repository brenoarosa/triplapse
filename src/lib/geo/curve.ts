import { haversineKm, lerpGeo } from '@/lib/geo/math';
import type { GeoPoint, RouteLeg } from '@/types/trip';

const visualPathCache = new WeakMap<RouteLeg, GeoPoint[]>();

/**
 * Compute max perpendicular deviation of a path from its straight chord (as a fraction of chord length).
 */
function measureCurvatureRatio(path: GeoPoint[]): number {
  if (path.length < 3) return 0;
  const start = path[0];
  const end = path[path.length - 1];
  const cosLat = Math.cos((((start.lat + end.lat) / 2) * Math.PI) / 180);
  const dx = (end.lng - start.lng) * cosLat;
  const dy = end.lat - start.lat;
  const chordLen = Math.hypot(dx, dy);
  if (chordLen < 1e-6) return 0;

  let maxDev = 0;
  for (let i = 1; i < path.length - 1; i++) {
    const px = (path[i].lng - start.lng) * cosLat;
    const py = path[i].lat - start.lat;
    const perp = Math.abs(dx * py - dy * px) / chordLen;
    if (perp > maxDev) maxDev = perp;
  }
  return maxDev / chordLen;
}

/**
 * Apply Chaikin corner-cutting smoothing while keeping exact start/end coordinates pinned.
 */
function smoothPolylineChaikin(points: GeoPoint[], iterations = 2): GeoPoint[] {
  let pts = points;
  for (let iter = 0; iter < iterations; iter++) {
    if (pts.length < 3) break;
    const next: GeoPoint[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (i > 0) next.push(lerpGeo(a, b, 0.25));
      if (i < pts.length - 2) next.push(lerpGeo(a, b, 0.75));
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

/**
 * Build a gracefully curved visual route path between leg endpoints.
 *  - Straight/geodesic legs (flights, manual stops, or nearly-straight GPS legs) receive a
 *    clean quadratic Bezier lateral bow (~12–16% of chord length) like classic travel maps.
 *  - Winding GPS tracks receive Chaikin spline smoothing so angular polyline bends flow naturally.
 * Shared identically by FrameState (camera + transport heading) and Canvas2D route rendering
 * so the moving icon always rides dead-center on the curved trail.
 */
export function getVisualLegPath(leg: RouteLeg): GeoPoint[] {
  const cached = visualPathCache.get(leg);
  if (cached) return cached;

  const raw = leg.path;
  if (raw.length < 2) {
    visualPathCache.set(leg, raw);
    return raw;
  }

  const start = raw[0];
  const end = raw[raw.length - 1];
  const distKm = haversineKm(start, end);
  if (distKm < 0.05) {
    visualPathCache.set(leg, raw);
    return raw;
  }

  const existingCurvature = measureCurvatureRatio(raw);
  const needsArcBow = leg.pathSource === 'geodesic-arc' || existingCurvature < 0.055;

  let result: GeoPoint[];
  if (needsArcBow) {
    const midLatRad = (((start.lat + end.lat) / 2) * Math.PI) / 180;
    const cosLat = Math.max(0.2, Math.cos(midLatRad));
    const dx = (end.lng - start.lng) * cosLat;
    const dy = end.lat - start.lat;
    const chord = Math.hypot(dx, dy);

    // Subtle graceful bow: slightly more pronounced on flights, gentle on ground legs
    const bowFactor =
      leg.transportMode === 'flight'
        ? 0.16
        : leg.pathSource === 'geodesic-arc'
          ? 0.13
          : 0.095;

    // Perpendicular normal pointing consistently "upward / northward" on mostly east-west legs,
    // or gently eastward/outward on mostly north-south legs for visual elegance
    let nx = -dy / chord;
    let ny = dx / chord;
    if (ny < -0.15 || (Math.abs(ny) <= 0.15 && nx < 0)) {
      nx = -nx;
      ny = -ny;
    }

    const offsetMag = chord * bowFactor;
    const steps = 64;
    const curved: GeoPoint[] = [];

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const base = lerpGeo(start, end, t);
      const lift = Math.sin(t * Math.PI) * offsetMag;
      curved.push({
        lat: Math.max(-85, Math.min(85, base.lat + ny * lift)),
        lng: base.lng + (nx * lift) / cosLat,
      });
    }
    result = curved;
  } else {
    // Winding Timeline GPS track: smooth sharp corners gently while preserving real geography
    result = smoothPolylineChaikin(raw, 2);
  }

  visualPathCache.set(leg, result);
  return result;
}
