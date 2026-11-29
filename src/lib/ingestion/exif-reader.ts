import exifr from 'exifr';
import { isValidGeoPoint } from '@/lib/geo/math';
import type { GeoPoint } from '@/types/trip';

export interface ExtractedExifMetadata {
  takenAtMs: number | null;
  location: GeoPoint | null;
  cameraMake?: string;
  cameraModel?: string;
  width?: number;
  height?: number;
}

/**
 * Parse an EXIF date string + optional EXIF OffsetTimeOriginal (e.g. "+09:00")
 * into accurate UTC epoch milliseconds.
 */
function parseExifTimestamp(rawDate: unknown, rawOffset: unknown): number | null {
  if (!rawDate) return null;

  // When exifr parses DateTimeOriginal as a Date object, it interprets EXIF local wall time
  // in the runtime's local timezone unless OffsetTimeOriginal is applied explicitly.
  if (typeof rawDate === 'string') {
    const cleaned = rawDate.trim().replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3').replace(' ', 'T');
    const offset = typeof rawOffset === 'string' && /^[+-]\d{2}:\d{2}$/.test(rawOffset.trim())
      ? rawOffset.trim()
      : '';
    const ms = Date.parse(offset ? `${cleaned}${offset}` : cleaned);
    if (Number.isFinite(ms)) return ms;
  }

  if (rawDate instanceof Date && Number.isFinite(rawDate.getTime())) {
    if (typeof rawOffset === 'string' && /^[+-]\d{2}:\d{2}$/.test(rawOffset.trim())) {
      // Reconstruct wall-clock fields as read by exifr and apply the explicit EXIF offset
      const y = rawDate.getFullYear();
      const mo = String(rawDate.getMonth() + 1).padStart(2, '0');
      const d = String(rawDate.getDate()).padStart(2, '0');
      const h = String(rawDate.getHours()).padStart(2, '0');
      const mi = String(rawDate.getMinutes()).padStart(2, '0');
      const s = String(rawDate.getSeconds()).padStart(2, '0');
      const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${rawOffset.trim()}`;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) return ms;
    }
    return rawDate.getTime();
  }

  return null;
}

/**
 * Extract EXIF capture timestamp and GPS coordinates from a File, Blob, Uint8Array, or ArrayBuffer.
 */
export async function extractExifMetadata(
  input: File | Blob | Uint8Array | ArrayBuffer
): Promise<ExtractedExifMetadata> {
  try {
    const parsed = (await exifr.parse(input, {
      gps: true,
      exif: true,
      tiff: true,
      reviveValues: true,
    })) as Record<string, unknown> | undefined;

    if (!parsed) {
      return { takenAtMs: null, location: null };
    }

    const offset =
      parsed.OffsetTimeOriginal ?? parsed.OffsetTimeDigitized ?? parsed.OffsetTime;
    const takenAtMs =
      parseExifTimestamp(parsed.DateTimeOriginal, offset) ??
      parseExifTimestamp(parsed.CreateDate, offset) ??
      parseExifTimestamp(parsed.ModifyDate, offset);

    const lat = typeof parsed.latitude === 'number' ? parsed.latitude : NaN;
    const lng = typeof parsed.longitude === 'number' ? parsed.longitude : NaN;
    const location = isValidGeoPoint({ lat, lng }) ? { lat, lng } : null;

    return {
      takenAtMs,
      location,
      cameraMake: typeof parsed.Make === 'string' ? parsed.Make.trim() : undefined,
      cameraModel: typeof parsed.Model === 'string' ? parsed.Model.trim() : undefined,
      width: typeof parsed.ExifImageWidth === 'number' ? parsed.ExifImageWidth : undefined,
      height: typeof parsed.ExifImageHeight === 'number' ? parsed.ExifImageHeight : undefined,
    };
  } catch {
    return { takenAtMs: null, location: null };
  }
}
