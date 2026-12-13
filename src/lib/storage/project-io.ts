import JSZip from 'jszip';
import { DEFAULT_LOCALE, getMessages, type Locale } from '@/lib/i18n';
import { processImageInBrowser } from '@/lib/ingestion/image-processor';
import {
  getBinaryInputSize,
  readZipEntryTextBounded,
  readZipEntryUint8ArrayBounded,
  ZipLimitError,
} from '@/lib/ingestion/zip-limits';
import { isMapThemeId } from '@/lib/map/styles';
import { parseIsoDateToUtcMs } from '@/lib/utils/trip-format';
import {
  DEFAULT_TRIP_SETTINGS,
  type AspectRatio,
  type CollageLayout,
  type DurationPreset,
  type GeoPoint,
  type LocationSource,
  type PhotoAsset,
  type PhotoSource,
  type RouteLeg,
  type TransportMode,
  type TripProject,
  type TripSettings,
  type TripStop,
} from '@/types/trip';
import { getAllTripAssets, saveTripWithAssets, type StoredAssetRecord } from './db';

export const BACKUP_IMPORT_LIMITS = {
  maxArchiveBytes: 256 * 1024 * 1024, // 256 MB compressed backup
  maxEntries: 2000,
  maxProjectJsonBytes: 10 * 1024 * 1024, // 10 MB project.json
  maxPhotos: 500,
  maxStops: 200,
  maxLegPathPoints: 512,
  maxPhotoBytes: 25 * 1024 * 1024, // 25 MB per single photo entry
  maxTotalUncompressedBytes: 256 * 1024 * 1024, // 256 MB total uncompressed
} as const;

export type BackupImportLimits = Partial<{ [K in keyof typeof BACKUP_IMPORT_LIMITS]: number }>;

const SAFE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype', '.', '..']);
const ALLOWED_ASPECT_RATIOS = new Set<AspectRatio>(['9:16', '1:1', '16:9']);
const ALLOWED_COLLAGE_LAYOUTS = new Set<CollageLayout>([
  'polaroid-stack',
  'editorial-grid',
  'hero-strip',
  'film-strip',
]);
const ALLOWED_TRANSPORT_MODES = new Set<TransportMode>([
  'flight',
  'train',
  'car',
  'walk',
  'ferry',
  'bus',
]);
const ALLOWED_PHOTO_SOURCES = new Set<PhotoSource>(['local', 'zip', 'takeout', 'demo']);
const ALLOWED_LOCATION_SOURCES = new Set<LocationSource>([
  'exif',
  'takeout-sidecar',
  'stop-date',
  'manual',
  'none',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isSafeArchiveSegmentId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    SAFE_ID_RE.test(value) &&
    !FORBIDDEN_KEYS.has(value) &&
    !value.includes('..')
  );
}

function sanitizeText(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, maxLen);
}

function sanitizeIsoDate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return Number.isFinite(parseIsoDateToUtcMs(trimmed)) ? trimmed : undefined;
}

function sanitizeGeoPoint(value: unknown): GeoPoint | null {
  if (!isPlainRecord(value)) return null;
  const lat = value.lat;
  const lng = value.lng;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function sanitizeSettings(raw: unknown): TripSettings {
  if (!isPlainRecord(raw)) {
    return { ...DEFAULT_TRIP_SETTINGS };
  }

  const aspectRatio: AspectRatio =
    typeof raw.aspectRatio === 'string' && ALLOWED_ASPECT_RATIOS.has(raw.aspectRatio as AspectRatio)
      ? (raw.aspectRatio as AspectRatio)
      : DEFAULT_TRIP_SETTINGS.aspectRatio;

  const mapTheme = isMapThemeId(raw.mapTheme) ? raw.mapTheme : DEFAULT_TRIP_SETTINGS.mapTheme;

  const durationPreset: DurationPreset =
    raw.durationPreset === 15 || raw.durationPreset === 30 || raw.durationPreset === 60
      ? raw.durationPreset
      : 'auto';

  const distanceUnit: 'km' | 'mi' = raw.distanceUnit === 'mi' ? 'mi' : 'km';

  return {
    aspectRatio,
    mapTheme,
    durationPreset,
    showIntro:
      typeof raw.showIntro === 'boolean' ? raw.showIntro : DEFAULT_TRIP_SETTINGS.showIntro,
    showOutroStats:
      typeof raw.showOutroStats === 'boolean'
        ? raw.showOutroStats
        : DEFAULT_TRIP_SETTINGS.showOutroStats,
    showTimelineHud:
      typeof raw.showTimelineHud === 'boolean'
        ? raw.showTimelineHud
        : DEFAULT_TRIP_SETTINGS.showTimelineHud,
    distanceUnit,
  };
}

function generateTripId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `trip-${crypto.randomUUID()}`;
  }
  return `trip-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Strictly validate and reconstruct an untrusted `project.json` payload from a
 * `.triplapse.zip` backup using explicit field allowlists, finite numeric bounds,
 * safe archive ID validation, and remapped fresh trip/photo IDs.
 */
export function validateAndSanitizeBackupProject(
  raw: unknown,
  newTripId: string,
  unsupportedMessage: string,
  limitOverrides?: BackupImportLimits
): { project: TripProject; idMap: Map<string, string> } {
  const limits = { ...BACKUP_IMPORT_LIMITS, ...limitOverrides };

  if (!isPlainRecord(raw)) {
    throw new Error(unsupportedMessage);
  }
  if (raw.schemaVersion !== 1) {
    throw new Error(unsupportedMessage);
  }
  if (
    !Array.isArray(raw.stops) ||
    !Array.isArray(raw.photos) ||
    !Array.isArray(raw.legs) ||
    !Array.isArray(raw.unplacedPhotoIds)
  ) {
    throw new Error(unsupportedMessage);
  }

  if (raw.photos.length > limits.maxPhotos) {
    throw new ZipLimitError(
      `Backup contains too many photos (${raw.photos.length}; limit is ${limits.maxPhotos}).`
    );
  }
  if (raw.stops.length > limits.maxStops) {
    throw new ZipLimitError(
      `Backup contains too many stops (${raw.stops.length}; limit is ${limits.maxStops}).`
    );
  }
  if (raw.legs.length > limits.maxStops) {
    throw new ZipLimitError(
      `Backup contains too many route legs (${raw.legs.length}; limit is ${limits.maxStops}).`
    );
  }

  const now = Date.now();
  const idMap = new Map<string, string>();
  const photos: PhotoAsset[] = [];

  for (let idx = 0; idx < raw.photos.length; idx++) {
    const item = raw.photos[idx];
    if (!isPlainRecord(item) || !isSafeArchiveSegmentId(item.id)) {
      throw new Error(unsupportedMessage);
    }
    if (idMap.has(item.id)) {
      throw new Error(unsupportedMessage);
    }

    const newId = `${newTripId}-p${idx + 1}`;
    idMap.set(item.id, newId);

    const rawFilename = sanitizeText(item.filename, 255) ?? `photo-${idx + 1}.jpg`;
    const basename = rawFilename.split(/[\\/]/).pop() || `photo-${idx + 1}.jpg`;
    const source: PhotoSource =
      typeof item.source === 'string' && ALLOWED_PHOTO_SOURCES.has(item.source as PhotoSource)
        ? (item.source as PhotoSource)
        : 'local';
    const takenAtMs =
      typeof item.takenAtMs === 'number' && Number.isFinite(item.takenAtMs)
        ? Math.round(item.takenAtMs)
        : null;
    const location = item.location === null || item.location === undefined
      ? null
      : sanitizeGeoPoint(item.location);
    const locationSource: LocationSource =
      typeof item.locationSource === 'string' &&
      ALLOWED_LOCATION_SOURCES.has(item.locationSource as LocationSource)
        ? (item.locationSource as LocationSource)
        : location
          ? 'manual'
          : 'none';
    const locationConfidence = clampFinite(item.locationConfidence, 0, 1, location ? 1 : 0);
    const width = Math.round(clampFinite(item.width, 1, 16_384, 1200));
    const height = Math.round(clampFinite(item.height, 1, 16_384, 900));
    const caption = sanitizeText(item.caption, 500);

    photos.push({
      id: newId,
      tripId: newTripId,
      filename: basename,
      source,
      takenAtMs,
      location,
      locationSource,
      locationConfidence,
      width,
      height,
      aspectRatio: width / height,
      ...(caption ? { caption } : {}),
    });
  }

  const validPhotoIds = new Set(idMap.values());
  const validStopIds = new Set<string>();
  const stops: TripStop[] = [];

  for (let idx = 0; idx < raw.stops.length; idx++) {
    const item = raw.stops[idx];
    if (!isPlainRecord(item) || !isSafeArchiveSegmentId(item.id)) {
      throw new Error(unsupportedMessage);
    }
    if (validStopIds.has(item.id)) {
      throw new Error(unsupportedMessage);
    }

    const center = sanitizeGeoPoint(item.center);
    if (!center) {
      throw new Error(unsupportedMessage);
    }

    if (!Array.isArray(item.allPhotoIds) || !Array.isArray(item.featuredPhotoIds)) {
      throw new Error(unsupportedMessage);
    }

    const startMs =
      typeof item.startMs === 'number' && Number.isFinite(item.startMs)
        ? Math.round(item.startMs)
        : now;
    const rawEndMs =
      typeof item.endMs === 'number' && Number.isFinite(item.endMs)
        ? Math.round(item.endMs)
        : startMs;
    const endMs = Math.max(startMs, rawEndMs);

    const startDateIso = sanitizeIsoDate(item.startDateIso);
    const rawEndDateIso = sanitizeIsoDate(item.endDateIso);
    const endDateIso =
      startDateIso && rawEndDateIso && rawEndDateIso < startDateIso
        ? startDateIso
        : rawEndDateIso;

    const allPhotoIds: string[] = [];
    const seenStopPhotos = new Set<string>();
    for (const oldPid of item.allPhotoIds) {
      if (typeof oldPid !== 'string') continue;
      const mapped = idMap.get(oldPid);
      if (mapped && validPhotoIds.has(mapped) && !seenStopPhotos.has(mapped)) {
        seenStopPhotos.add(mapped);
        allPhotoIds.push(mapped);
      }
    }

    const featuredPhotoIds: string[] = [];
    const seenFeatured = new Set<string>();
    for (const oldPid of item.featuredPhotoIds) {
      if (featuredPhotoIds.length >= 4) break;
      if (typeof oldPid !== 'string') continue;
      const mapped = idMap.get(oldPid);
      if (mapped && seenStopPhotos.has(mapped) && !seenFeatured.has(mapped)) {
        seenFeatured.add(mapped);
        featuredPhotoIds.push(mapped);
      }
    }

    const collageLayout: CollageLayout =
      typeof item.collageLayout === 'string' &&
      ALLOWED_COLLAGE_LAYOUTS.has(item.collageLayout as CollageLayout)
        ? (item.collageLayout as CollageLayout)
        : 'polaroid-stack';

    const name = sanitizeText(item.name, 160) ?? `Stop ${idx + 1}`;
    const region = sanitizeText(item.region, 160);
    const customZoom =
      typeof item.customZoom === 'number' && Number.isFinite(item.customZoom)
        ? clampFinite(item.customZoom, 1, 18, 10)
        : undefined;
    const holdDurationMs =
      typeof item.holdDurationMs === 'number' && Number.isFinite(item.holdDurationMs)
        ? Math.round(clampFinite(item.holdDurationMs, 500, 15_000, 3200))
        : undefined;

    validStopIds.add(item.id);
    stops.push({
      id: item.id,
      order: idx,
      name,
      ...(region ? { region } : {}),
      center,
      startMs,
      endMs,
      ...(startDateIso ? { startDateIso } : {}),
      ...(endDateIso ? { endDateIso } : {}),
      allPhotoIds,
      featuredPhotoIds,
      collageLayout,
      ...(customZoom !== undefined ? { customZoom } : {}),
      ...(holdDurationMs !== undefined ? { holdDurationMs } : {}),
    });
  }

  const legs: RouteLeg[] = [];
  for (let idx = 0; idx < raw.legs.length; idx++) {
    const item = raw.legs[idx];
    if (!isPlainRecord(item) || !isSafeArchiveSegmentId(item.id)) {
      throw new Error(unsupportedMessage);
    }
    if (
      typeof item.fromStopId !== 'string' ||
      typeof item.toStopId !== 'string' ||
      !validStopIds.has(item.fromStopId) ||
      !validStopIds.has(item.toStopId)
    ) {
      throw new Error(unsupportedMessage);
    }
    if (!Array.isArray(item.path) || item.path.length > limits.maxLegPathPoints) {
      throw new Error(unsupportedMessage);
    }

    const path: GeoPoint[] = [];
    for (const pt of item.path) {
      const validPt = sanitizeGeoPoint(pt);
      if (!validPt) {
        throw new Error(unsupportedMessage);
      }
      path.push(validPt);
    }
    if (path.length < 2) {
      throw new Error(unsupportedMessage);
    }

    const transportMode: TransportMode =
      typeof item.transportMode === 'string' &&
      ALLOWED_TRANSPORT_MODES.has(item.transportMode as TransportMode)
        ? (item.transportMode as TransportMode)
        : 'car';

    const distanceKm = clampFinite(item.distanceKm, 0, 50_000, 0);

    legs.push({
      id: item.id,
      fromStopId: item.fromStopId,
      toStopId: item.toStopId,
      transportMode,
      path,
      pathSource: 'geodesic-arc',
      distanceKm,
    });
  }

  const unplacedPhotoIds: string[] = [];
  const seenUnplaced = new Set<string>();
  for (const oldPid of raw.unplacedPhotoIds) {
    if (typeof oldPid !== 'string') continue;
    const mapped = idMap.get(oldPid);
    if (mapped && validPhotoIds.has(mapped) && !seenUnplaced.has(mapped)) {
      seenUnplaced.add(mapped);
      unplacedPhotoIds.push(mapped);
    }
  }

  const title = sanitizeText(raw.title, 200) ?? 'My Trip';
  const subtitle = sanitizeText(raw.subtitle, 300);
  const subtitleCustomized =
    typeof raw.subtitleCustomized === 'boolean' ? raw.subtitleCustomized : undefined;

  const project: TripProject = {
    id: newTripId,
    schemaVersion: 1,
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(subtitleCustomized !== undefined ? { subtitleCustomized } : {}),
    createdAtMs: now,
    updatedAtMs: now,
    photos,
    stops,
    legs,
    unplacedPhotoIds,
    settings: sanitizeSettings(raw.settings),
  };

  return { project, idMap };
}

/**
 * Export a TripProject + all downscaled photo blobs into a portable `.triplapse.zip` backup file.
 */
export async function exportTripBackupZip(trip: TripProject): Promise<Blob> {
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(trip, null, 2));

  const assets = await getAllTripAssets(trip.id);
  const folder = zip.folder('photos');
  for (const asset of assets) {
    const ext = asset.workingBlob.type.includes('webp') ? 'webp' : 'jpg';
    folder?.file(`${asset.id}.${ext}`, asset.workingBlob);
  }

  return zip.generateAsync({ type: 'blob' });
}

/**
 * Import a `.triplapse.zip` backup file into IndexedDB under a fresh unique trip ID,
 * with strict schema validation, decompression bounds, and atomic persistence.
 */
export async function importTripBackupZip(
  file: File | Blob,
  locale: Locale = DEFAULT_LOCALE,
  limitOverrides?: BackupImportLimits
): Promise<TripProject> {
  const limits = { ...BACKUP_IMPORT_LIMITS, ...limitOverrides };
  const t = getMessages(locale);

  const archiveBytes = getBinaryInputSize(file);
  if (archiveBytes > limits.maxArchiveBytes) {
    throw new ZipLimitError(
      `Backup archive is too large (${Math.round(archiveBytes / (1024 * 1024))} MB; limit is ${Math.round(limits.maxArchiveBytes / (1024 * 1024))} MB).`
    );
  }

  const zip = await JSZip.loadAsync(file);

  let entryCount = 0;
  zip.forEach(() => {
    entryCount++;
  });
  if (entryCount > limits.maxEntries) {
    throw new ZipLimitError(
      `Backup archive contains too many entries (limit is ${limits.maxEntries}).`
    );
  }

  const projectFile = zip.file('project.json');
  if (!projectFile) {
    throw new Error(t.importWizard.errorInvalidBackupFile);
  }

  const projectJsonText = await readZipEntryTextBounded(
    projectFile,
    Math.min(limits.maxProjectJsonBytes, limits.maxTotalUncompressedBytes),
    'project.json'
  );
  let totalUncompressedBytes = new TextEncoder().encode(projectJsonText).byteLength;

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(projectJsonText);
  } catch {
    throw new Error(t.importWizard.errorUnsupportedBackup);
  }

  const newTripId = generateTripId();
  const { project: restored, idMap } = validateAndSanitizeBackupProject(
    parsedRaw,
    newTripId,
    t.importWizard.errorUnsupportedBackup,
    limits
  );

  // Restore photo blobs from archive in memory with bounded decompression before atomic commit
  const assetRecords: StoredAssetRecord[] = [];
  if (zip.folder('photos')) {
    for (const [oldId, newId] of idMap.entries()) {
      const candidates: Array<{ path: string; mime: string }> = [
        { path: `photos/${oldId}.webp`, mime: 'image/webp' },
        { path: `photos/${oldId}.jpg`, mime: 'image/jpeg' },
        { path: `photos/${oldId}.jpeg`, mime: 'image/jpeg' },
      ];
      let matched: { entry: JSZip.JSZipObject; path: string; mime: string } | null = null;
      for (const c of candidates) {
        const entry = zip.file(c.path);
        if (entry && !entry.dir) {
          matched = { entry, path: c.path, mime: c.mime };
          break;
        }
      }
      if (!matched) continue;

      const remainingBudget = limits.maxTotalUncompressedBytes - totalUncompressedBytes;
      const bytes = await readZipEntryUint8ArrayBounded(
        matched.entry,
        Math.min(limits.maxPhotoBytes, remainingBudget),
        matched.path
      );
      totalUncompressedBytes += bytes.byteLength;

      const blob = new Blob([bytes as unknown as BlobPart], { type: matched.mime });
      const processed = await processImageInBrowser(blob);
      assetRecords.push({
        id: newId,
        tripId: newTripId,
        workingBlob: processed.workingBlob,
        thumbBlob: processed.thumbBlob,
      });
    }
  }

  await saveTripWithAssets(restored, assetRecords);
  return restored;
}
