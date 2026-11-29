import type { GeoPoint, TransportMode } from './trip';

export interface TimelineVisit {
  startMs: number;
  endMs: number;
  location: GeoPoint;
  semanticType?: string;
  placeId?: string;
  probability: number;
}

export interface TimelineActivity {
  startMs: number;
  endMs: number;
  start: GeoPoint;
  end: GeoPoint;
  distanceMeters: number;
  rawActivityType: string;
  transportMode: TransportMode;
  probability: number;
}

export interface TimelinePathPoint {
  timeMs: number;
  location: GeoPoint;
}

export interface NormalizedTimeline {
  format: 'android' | 'ios';
  visits: TimelineVisit[];
  activities: TimelineActivity[];
  pathPoints: TimelinePathPoint[];
  declaredHome?: GeoPoint;
  minTimeMs: number;
  maxTimeMs: number;
}

export interface DetectedTrip {
  id: string;
  startMs: number;
  endMs: number;
  dayCount: number;
  visitCount: number;
  maxDistanceFromHomeKm: number;
  estimatedTravelKm: number;
  center: GeoPoint;
  farthestPoint: GeoPoint;
  label: string;
}
