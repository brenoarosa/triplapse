import JSZip from 'jszip';
import { isValidGeoPoint } from '@/lib/geo/math';
import { extractExifMetadata } from './exif-reader';
import {
  getBinaryInputSize,
  readZipEntryTextBounded,
  readZipEntryUint8ArrayBounded,
  ZipLimitError,
} from './zip-limits';
import type { GeoPoint, LocationSource, PhotoSource } from '@/types/trip';

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|heic|heif)$/i;

export const ZIP_IMPORT_LIMITS = {
  maxArchiveBytes: 512 * 1024 * 1024, // 512 MB compressed archive
  maxEntries: 5000,
  maxPhotos: 500,
  maxSidecarBytes: 256 * 1024, // 256 KB per JSON sidecar
  maxTotalSidecarBytes: 16 * 1024 * 1024, // 16 MB across all JSON sidecars
  maxPhotoBytes: 50 * 1024 * 1024, // 50 MB per uncompressed photo
  maxTotalUncompressedBytes: 512 * 1024 * 1024, // 512 MB cumulative uncompressed budget
} as const;

export type ZipImportLimits = Partial<{ [K in keyof typeof ZIP_IMPORT_LIMITS]: number }>;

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

function getPathBasename(relPath: string): string {
  const parts = relPath.split(/[\\/]/);
  return parts[parts.length - 1] || relPath;
}

/**
 * Stream photos one at a time out of a Google Photos "Download all" album ZIP or
 * Google Takeout ZIP while enforcing archive size, entry count, and uncompressed
 * decompression ceilings (preventing zip-bomb and large-Takeout OOM crashes).
 */
export async function streamPhotosFromZip(
  input: File | Blob | Uint8Array | ArrayBuffer,
  onPhoto: (photo: ExtractedZipPhoto, index: number, total: number) => Promise<void> | void,
  limitOverrides?: ZipImportLimits
): Promise<number> {
  const limits = { ...ZIP_IMPORT_LIMITS, ...limitOverrides };
  const archiveBytes = getBinaryInputSize(input);
  if (archiveBytes > limits.maxArchiveBytes) {
    throw new ZipLimitError(
      `ZIP archive is too large (${Math.round(archiveBytes / (1024 * 1024))} MB; limit is ${Math.round(limits.maxArchiveBytes / (1024 * 1024))} MB).`
    );
  }

  const zip = await JSZip.loadAsync(input);

  // Index JSON sidecars by normalized path and basename
  const sidecarByPath = new Map<string, TakeoutSidecar>();
  const sidecarByBasename = new Map<string, TakeoutSidecar>();

  const jsonEntries: Array<{ path: string; obj: JSZip.JSZipObject }> = [];
  const imageEntries: Array<{ path: string; obj: JSZip.JSZipObject }> = [];
  let totalEntries = 0;

  zip.forEach((relPath, obj) => {
    totalEntries++;
    if (totalEntries > limits.maxEntries) return;
    if (obj.dir) return;
    if (
      relPath.startsWith('__MACOSX/') ||
      relPath.split(/[\\/]/).some((seg) => seg.startsWith('.'))
    ) {
      return;
    }
    if (relPath.toLowerCase().endsWith('.json')) {
      jsonEntries.push({ path: relPath, obj });
    } else if (IMAGE_EXT_RE.test(relPath)) {
      imageEntries.push({ path: relPath, obj });
    }
  });

  if (totalEntries > limits.maxEntries) {
    throw new ZipLimitError(
      `ZIP archive contains too many entries (limit is ${limits.maxEntries}).`
    );
  }
  if (imageEntries.length > limits.maxPhotos) {
    throw new ZipLimitError(
      `ZIP archive contains too many photos (${imageEntries.length}; limit is ${limits.maxPhotos}).`
    );
  }

  let totalUncompressedBytes = 0;
  let totalSidecarBytes = 0;

  for (const entry of jsonEntries) {
    const remainingTotal = limits.maxTotalUncompressedBytes - totalUncompressedBytes;
    const remainingSidecar = limits.maxTotalSidecarBytes - totalSidecarBytes;
    const budget = Math.min(limits.maxSidecarBytes, remainingSidecar, remainingTotal);
    if (budget <= 0) {
      throw new ZipLimitError('ZIP archive exceeded the maximum allowed metadata size.');
    }

    try {
      const text = await readZipEntryTextBounded(entry.obj, budget, entry.path);
      const byteEstimate = new TextEncoder().encode(text).byteLength;
      totalSidecarBytes += byteEstimate;
      totalUncompressedBytes += byteEstimate;

      const parsed = JSON.parse(text) as TakeoutSidecar;
      if (parsed && typeof parsed === 'object') {
        const normalizedPath = entry.path.replace(/\\/g, '/').toLowerCase();
        sidecarByPath.set(normalizedPath, parsed);
        const base = getPathBasename(entry.path).toLowerCase();
        if (base) sidecarByBasename.set(base, parsed);
      }
    } catch (err) {
      if (err instanceof ZipLimitError) throw err;
      // Skip malformed JSON sidecars gracefully
    }
  }

  const hasTakeoutSidecars = sidecarByPath.size > 0;
  const totalPhotos = imageEntries.length;

  for (let idx = 0; idx < totalPhotos; idx++) {
    const entry = imageEntries[idx];
    const remainingTotal = limits.maxTotalUncompressedBytes - totalUncompressedBytes;
    const photoBudget = Math.min(limits.maxPhotoBytes, remainingTotal);
    const bytes = await readZipEntryUint8ArrayBounded(entry.obj, photoBudget, entry.path);
    totalUncompressedBytes += bytes.byteLength;

    const filename = getPathBasename(entry.path);
    const exif = await extractExifMetadata(bytes);

    // Look up matching Takeout sidecar (`photo.jpg.supplemental-metadata.json` or `photo.jpg.json`)
    const lowerPath = entry.path.replace(/\\/g, '/').toLowerCase();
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

    await onPhoto(
      {
        filename,
        bytes,
        mimeType: guessMimeType(filename),
        source: hasTakeoutSidecars ? 'takeout' : 'zip',
        takenAtMs,
        location,
        locationSource,
        locationConfidence,
        caption: sidecarMeta.caption,
      },
      idx,
      totalPhotos
    );
  }

  return totalPhotos;
}

/**
 * Unpack a Google Photos "Download all" album ZIP or a Google Takeout ZIP.
 * Automatically pairs `.json` / `.supplemental-metadata.json` sidecar files when present.
 */
export async function extractPhotosFromZip(
  input: File | Blob | Uint8Array | ArrayBuffer,
  limitOverrides?: ZipImportLimits
): Promise<ExtractedZipPhoto[]> {
  const results: ExtractedZipPhoto[] = [];
  await streamPhotosFromZip(
    input,
    (photo) => {
      results.push(photo);
    },
    limitOverrides
  );
  return results;
}
