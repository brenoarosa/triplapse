import JSZip from 'jszip';
import { isValidGeoPoint } from '@/lib/geo/math';
import { extractExifMetadata } from './exif-reader';
import type { GeoPoint, LocationSource, PhotoSource } from '@/types/trip';

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|heic|heif)$/i;

export interface ExtractedZipPhoto {
  filename: string;
  bytes: Uint8Array;
  mimeType: string;
  source: PhotoSource;
  takenAtMs: number | null;
  location: GeoPoint | null;
  locationSource: LocationSource;
  locationConfidence: number;
  caption?: string;
}

interface TakeoutSidecar {
  title?: string;
  description?: string;
  photoTakenTime?: { timestamp?: string };
  geoData?: { latitude?: number; longitude?: number };
  geoDataExif?: { latitude?: number; longitude?: number };
}

function guessMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
  return 'image/jpeg';
}

function extractSidecarMeta(sidecar: TakeoutSidecar | undefined): {
  takenAtMs: number | null;
  location: GeoPoint | null;
  caption?: string;
} {
  if (!sidecar) return { takenAtMs: null, location: null };

  const tsSec = sidecar.photoTakenTime?.timestamp
    ? parseInt(sidecar.photoTakenTime.timestamp, 10)
    : NaN;
  const takenAtMs = Number.isFinite(tsSec) && tsSec > 0 ? tsSec * 1000 : null;

  const exifGeo = sidecar.geoDataExif;
  const baseGeo = sidecar.geoData;
  let location: GeoPoint | null = null;
  if (
    exifGeo &&
    typeof exifGeo.latitude === 'number' &&
    typeof exifGeo.longitude === 'number' &&
    isValidGeoPoint({ lat: exifGeo.latitude, lng: exifGeo.longitude })
  ) {
    location = { lat: exifGeo.latitude, lng: exifGeo.longitude };
  } else if (
    baseGeo &&
    typeof baseGeo.latitude === 'number' &&
    typeof baseGeo.longitude === 'number' &&
    isValidGeoPoint({ lat: baseGeo.latitude, lng: baseGeo.longitude })
  ) {
    location = { lat: baseGeo.latitude, lng: baseGeo.longitude };
  }

  const caption =
    typeof sidecar.description === 'string' && sidecar.description.trim().length > 0
      ? sidecar.description.trim()
      : undefined;

  return { takenAtMs, location, caption };
}

/**
 * Unpack a Google Photos "Download all" album ZIP or a Google Takeout ZIP.
 * Automatically pairs `.json` / `.supplemental-metadata.json` sidecar files when present.
 */
export async function extractPhotosFromZip(
  input: File | Blob | Uint8Array | ArrayBuffer
): Promise<ExtractedZipPhoto[]> {
  const zip = await JSZip.loadAsync(input);

  // Index JSON sidecars by normalized path and basename
  const sidecarByPath = new Map<string, TakeoutSidecar>();
  const sidecarByBasename = new Map<string, TakeoutSidecar>();

  const jsonEntries: Array<{ path: string; obj: JSZip.JSZipObject }> = [];
  const imageEntries: Array<{ path: string; obj: JSZip.JSZipObject }> = [];

  zip.forEach((relPath, obj) => {
    if (obj.dir) return;
    if (relPath.startsWith('__MACOSX/') || relPath.split('/').some((seg) => seg.startsWith('.'))) {
      return;
    }
    if (relPath.toLowerCase().endsWith('.json')) {
      jsonEntries.push({ path: relPath, obj });
    } else if (IMAGE_EXT_RE.test(relPath)) {
      imageEntries.push({ path: relPath, obj });
    }
  });

  for (const entry of jsonEntries) {
    try {
      const text = await entry.obj.async('text');
      const parsed = JSON.parse(text) as TakeoutSidecar;
      sidecarByPath.set(entry.path.toLowerCase(), parsed);
      const base = entry.path.split('/').pop()?.toLowerCase();
      if (base) sidecarByBasename.set(base, parsed);
    } catch {
      // Skip malformed JSON sidecars gracefully
    }
  }

  const hasTakeoutSidecars = sidecarByPath.size > 0;
  const results: ExtractedZipPhoto[] = [];

  for (const entry of imageEntries) {
    const bytes = await entry.obj.async('uint8array');
    const filename = entry.path.split('/').pop() ?? entry.path;
    const exif = await extractExifMetadata(bytes);

    // Look up matching Takeout sidecar (`photo.jpg.supplemental-metadata.json` or `photo.jpg.json`)
    const lowerPath = entry.path.toLowerCase();
    const lowerBase = filename.toLowerCase();
    const sidecar =
      sidecarByPath.get(`${lowerPath}.supplemental-metadata.json`) ??
      sidecarByPath.get(`${lowerPath}.json`) ??
      sidecarByBasename.get(`${lowerBase}.supplemental-metadata.json`) ??
      sidecarByBasename.get(`${lowerBase}.json`);
    const sidecarMeta = extractSidecarMeta(sidecar);

    const takenAtMs = exif.takenAtMs ?? sidecarMeta.takenAtMs;
    let location: GeoPoint | null = null;
    let locationSource: LocationSource = 'none';
    let locationConfidence = 0;

    if (exif.location) {
      location = exif.location;
      locationSource = 'exif';
      locationConfidence = 1.0;
    } else if (sidecarMeta.location) {
      location = sidecarMeta.location;
      locationSource = 'takeout-sidecar';
      locationConfidence = 0.95;
    }

    results.push({
      filename,
      bytes,
      mimeType: guessMimeType(filename),
      source: hasTakeoutSidecars ? 'takeout' : 'zip',
      takenAtMs,
      location,
      locationSource,
      locationConfidence,
      caption: sidecarMeta.caption,
    });
  }

  return results;
}
