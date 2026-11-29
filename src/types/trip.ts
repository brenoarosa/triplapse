export type AspectRatio = '9:16' | '1:1' | '16:9';
export type MapThemeId = 'clean-light' | 'dark-modern' | 'warm-vintage';
export type DurationPreset = 'auto' | 15 | 30 | 60;
export type TransportMode = 'flight' | 'train' | 'car' | 'walk' | 'ferry' | 'bus';
export type CollageLayout = 'polaroid-stack' | 'editorial-grid' | 'hero-strip' | 'film-strip';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export type PhotoSource = 'local' | 'zip' | 'takeout' | 'demo';
export type LocationSource =
  | 'exif'
  | 'takeout-sidecar'
  | 'timeline-exact'
  | 'timeline-interpolated'
  | 'timeline-nearest'
  | 'stop-date'
  | 'manual'
  | 'none';

export interface PhotoAsset {
  id: string;
  tripId: string;
  filename: string;
  source: PhotoSource;
  takenAtMs: number | null;
  location: GeoPoint | null;
  locationSource: LocationSource;
  locationConfidence: number; // 0..1
  width: number;
  height: number;
  aspectRatio: number;
  caption?: string;
}

export interface TripStop {
  id: string;
  order: number;
  name: string;
  region?: string;
  center: GeoPoint;
  startMs: number;
  endMs: number;
  allPhotoIds: string[];
  featuredPhotoIds: string[]; // 0..4 curated photos displayed in popup collage (0 = transit/home stop)
  collageLayout: CollageLayout;
  customZoom?: number;
  holdDurationMs?: number;
}

export interface RouteLeg {
  id: string;
  fromStopId: string;
  toStopId: string;
  transportMode: TransportMode;
  path: GeoPoint[];
  pathSource: 'timeline-gps' | 'geodesic-arc';
  distanceKm: number;
}

export interface TripSettings {
  aspectRatio: AspectRatio;
  mapTheme: MapThemeId;
  durationPreset: DurationPreset;
  showIntro: boolean;
  showOutroStats: boolean;
  showTimelineHud: boolean;
  distanceUnit: 'km' | 'mi';
}

export interface TripProject {
  id: string;
  schemaVersion: 1;
  title: string;
  subtitle?: string;
  createdAtMs: number;
  updatedAtMs: number;
  photos: PhotoAsset[];
  stops: TripStop[];
  legs: RouteLeg[];
  unplacedPhotoIds: string[];
  settings: TripSettings;
}

export interface ExportResolutionSpec {
  width: number;
  height: number;
  bitrate: number;
  label: string;
}

export const DEFAULT_TRIP_SETTINGS: TripSettings = {
  aspectRatio: '9:16',
  mapTheme: 'clean-light',
  durationPreset: 'auto',
  showIntro: true,
  showOutroStats: true,
  showTimelineHud: true,
  distanceUnit: 'km',
};

export function getExportDimensions(
  aspectRatio: AspectRatio,
  quality: '1080p' | '720p',
  fps: 30 | 60 = 30
): ExportResolutionSpec {
  const fpsScale = fps === 60 ? 1.4 : 1;
  if (aspectRatio === '9:16') {
    return quality === '1080p'
      ? { width: 1080, height: 1920, bitrate: Math.round(7_000_000 * fpsScale), label: '1080 × 1920 (HD)' }
      : { width: 720, height: 1280, bitrate: Math.round(3_500_000 * fpsScale), label: '720 × 1280 (Fast)' };
  }
  if (aspectRatio === '1:1') {
    return quality === '1080p'
      ? { width: 1080, height: 1080, bitrate: Math.round(6_000_000 * fpsScale), label: '1080 × 1080 (HD)' }
      : { width: 720, height: 720, bitrate: Math.round(3_000_000 * fpsScale), label: '720 × 720 (Fast)' };
  }
  return quality === '1080p'
    ? { width: 1920, height: 1080, bitrate: Math.round(7_500_000 * fpsScale), label: '1920 × 1080 (HD)' }
    : { width: 1280, height: 720, bitrate: Math.round(3_800_000 * fpsScale), label: '1280 × 720 (Fast)' };
}
