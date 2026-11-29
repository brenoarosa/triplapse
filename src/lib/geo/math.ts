import type { GeoPoint } from '@/types/trip';

const EARTH_RADIUS_KM = 6371.0088;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function isValidGeoPoint(pt: GeoPoint | null | undefined): pt is GeoPoint {
  if (!pt) return false;
  if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) return false;
  if (Math.abs(pt.lat) > 90 || Math.abs(pt.lng) > 180) return false;
  // Filter Null Island (0, 0) invalid GPS tags
  if (Math.abs(pt.lat) < 0.0001 && Math.abs(pt.lng) < 0.0001) return false;
  return true;
}

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearingDegrees(from: GeoPoint, to: GeoPoint): number {
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function lerpGeo(a: GeoPoint, b: GeoPoint, t: number): GeoPoint {
  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
  };
}

export function medianGeoPoint(points: GeoPoint[]): GeoPoint {
  if (points.length === 0) return { lat: 0, lng: 0 };
  if (points.length === 1) return { ...points[0] };
  const lats = points.map((p) => p.lat).sort((a, b) => a - b);
  const lngs = points.map((p) => p.lng).sort((a, b) => a - b);
  const mid = Math.floor(points.length / 2);
  const lat = points.length % 2 === 1 ? lats[mid] : (lats[mid - 1] + lats[mid]) / 2;
  const lng = points.length % 2 === 1 ? lngs[mid] : (lngs[mid - 1] + lngs[mid]) / 2;
  return { lat, lng };
}

export function computeBoundsDiagonalKm(points: GeoPoint[]): number {
  if (points.length < 2) return 0;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  return haversineKm({ lat: minLat, lng: minLng }, { lat: maxLat, lng: maxLng });
}

export function computeBounds(points: GeoPoint[]): {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  center: GeoPoint;
} {
  if (points.length === 0) {
    return { minLat: 0, maxLat: 0, minLng: 0, maxLng: 0, center: { lat: 0, lng: 0 } };
  }
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  return {
    minLat,
    maxLat,
    minLng,
    maxLng,
    center: { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 },
  };
}

export function polylineLengthKm(path: GeoPoint[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += haversineKm(path[i - 1], path[i]);
  }
  return total;
}

/**
 * Sample a point and local heading bearing along a polyline at normalized progress t in [0, 1].
 */
export function samplePolyline(
  path: GeoPoint[],
  t: number
): { point: GeoPoint; bearingDeg: number } {
  if (path.length === 0) return { point: { lat: 0, lng: 0 }, bearingDeg: 0 };
  if (path.length === 1) return { point: path[0], bearingDeg: 0 };

  const clampedT = Math.max(0, Math.min(1, t));
  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 1; i < path.length; i++) {
    const len = haversineKm(path[i - 1], path[i]);
    segLengths.push(len);
    totalLen += len;
  }

  if (totalLen < 1e-6) {
    return { point: path[0], bearingDeg: 0 };
  }

  const targetDist = clampedT * totalLen;
  let accum = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i];
    if (accum + segLen >= targetDist || i === segLengths.length - 1) {
      const localT = segLen > 0 ? Math.max(0, Math.min(1, (targetDist - accum) / segLen)) : 0;
      const p0 = path[i];
      const p1 = path[i + 1];
      return {
        point: lerpGeo(p0, p1, localT),
        bearingDeg: bearingDegrees(p0, p1),
      };
    }
    accum += segLen;
  }

  const lastIdx = path.length - 1;
  return {
    point: path[lastIdx],
    bearingDeg: bearingDegrees(path[lastIdx - 1], path[lastIdx]),
  };
}

/**
 * Slice a polyline from start up to normalized distance progress t in [0, 1].
 */
export function slicePolyline(path: GeoPoint[], t: number): GeoPoint[] {
  if (path.length < 2) return path;
  const clampedT = Math.max(0, Math.min(1, t));
  if (clampedT <= 0) return [path[0]];
  if (clampedT >= 1) return path;

  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 1; i < path.length; i++) {
    const len = haversineKm(path[i - 1], path[i]);
    segLengths.push(len);
    totalLen += len;
  }
  if (totalLen < 1e-6) return [path[0]];

  const targetDist = clampedT * totalLen;
  const out: GeoPoint[] = [path[0]];
  let accum = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i];
    if (accum + segLen < targetDist) {
      out.push(path[i + 1]);
      accum += segLen;
    } else {
      const localT = segLen > 0 ? (targetDist - accum) / segLen : 0;
      out.push(lerpGeo(path[i], path[i + 1], Math.max(0, Math.min(1, localT))));
      break;
    }
  }
  return out;
}
