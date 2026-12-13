import { formatNumber, type Locale } from '@/lib/i18n';
import type { TripStop } from '@/types/trip';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parse a canonical "YYYY-MM-DD" calendar date into a UTC epoch timestamp
 * at `hourUtc` (defaults to 12:00 UTC) without any longitude shifting.
 * Returns `NaN` for malformed or non-existent calendar dates (e.g. Feb 30).
 */
export function parseIsoDateToUtcMs(dateIso: string, hourUtc = 12): number {
  const trimmed = dateIso.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return NaN;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const noonMs = Date.UTC(year, month - 1, day, 12, 0, 0, 0);
  const check = new Date(noonMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return NaN;
  }

  return Date.UTC(year, month - 1, day, hourUtc, 0, 0, 0);
}

/**
 * Return today's local calendar date as "YYYY-MM-DD".
 */
export function todayIso(): string {
  const now = new Date();
  const y = String(now.getFullYear()).padStart(4, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Resolve a stop's canonical "YYYY-MM-DD" date range, preferring explicit
 * `startDateIso`/`endDateIso` and falling back to UTC date extraction from
 * `startMs`/`endMs`.
 */
export function getStopDateRangeIso(
  stop: Pick<TripStop, 'startMs' | 'endMs' | 'startDateIso' | 'endDateIso'>
): { startDateIso: string; endDateIso: string } {
  const validStartIso =
    typeof stop.startDateIso === 'string' && Number.isFinite(parseIsoDateToUtcMs(stop.startDateIso))
      ? stop.startDateIso.trim()
      : Number.isFinite(stop.startMs)
        ? new Date(stop.startMs).toISOString().slice(0, 10)
        : todayIso();

  const rawEndIso =
    typeof stop.endDateIso === 'string' && Number.isFinite(parseIsoDateToUtcMs(stop.endDateIso))
      ? stop.endDateIso.trim()
      : Number.isFinite(stop.endMs)
        ? new Date(stop.endMs).toISOString().slice(0, 10)
        : validStartIso;

  const endDateIso = rawEndIso < validStartIso ? validStartIso : rawEndIso;
  return { startDateIso: validStartIso, endDateIso };
}

/**
 * Shift a canonical "YYYY-MM-DD" date by `deltaDays` calendar days.
 */
export function addDaysIso(dateIso: string, deltaDays: number): string {
  const ms = parseIsoDateToUtcMs(dateIso, 12);
  if (!Number.isFinite(ms)) return todayIso();
  const shifted = ms + Math.trunc(deltaDays) * 86_400_000;
  return new Date(shifted).toISOString().slice(0, 10);
}

/**
 * Ensure `startDateIso <= endDateIso` when either field is edited.
 */
export function clampDateRangeIso(
  startDateIso: string,
  endDateIso: string,
  changedField: 'start' | 'end'
): { startDateIso: string; endDateIso: string } {
  const startValid = Number.isFinite(parseIsoDateToUtcMs(startDateIso));
  const endValid = Number.isFinite(parseIsoDateToUtcMs(endDateIso));

  if (!startValid && !endValid) {
    const fallback = todayIso();
    return { startDateIso: fallback, endDateIso: fallback };
  }
  if (!startValid) {
    const cleanEnd = endDateIso.trim();
    return { startDateIso: cleanEnd, endDateIso: cleanEnd };
  }
  if (!endValid) {
    const cleanStart = startDateIso.trim();
    return { startDateIso: cleanStart, endDateIso: cleanStart };
  }

  const cleanStart = startDateIso.trim();
  const cleanEnd = endDateIso.trim();
  if (cleanStart > cleanEnd) {
    return changedField === 'start'
      ? { startDateIso: cleanStart, endDateIso: cleanStart }
      : { startDateIso: cleanEnd, endDateIso: cleanEnd };
  }
  return { startDateIso: cleanStart, endDateIso: cleanEnd };
}

/**
 * Format a distance in kilometers into localized `"1,240 km"` or `"770 mi"`.
 */
export function formatDistanceValue(
  distanceKm: number,
  unit: 'km' | 'mi',
  locale: Locale
): string {
  const safeKm = Number.isFinite(distanceKm) ? Math.max(0, distanceKm) : 0;
  const val = unit === 'mi' ? Math.round(safeKm * 0.621371) : Math.round(safeKm);
  return `${formatNumber(val, locale)} ${unit}`;
}

const NON_NFD_LATIN_MAP: Record<string, string> = {
  Ł: 'L',
  ł: 'l',
  Ø: 'O',
  ø: 'o',
  Đ: 'D',
  đ: 'd',
  Ð: 'D',
  ð: 'd',
  ß: 'ss',
  Æ: 'AE',
  æ: 'ae',
  Œ: 'OE',
  œ: 'oe',
};

/**
 * Normalize a trip title into an ASCII filename slug (transliterating non-NFD
 * Latin characters and stripping NFD diacritics first).
 */
export function slugifyFilename(title: string, fallback = 'trip'): string {
  const transliterated = title.replace(
    /[ŁłØøĐđÐðßÆæŒœ]/g,
    (ch) => NON_NFD_LATIN_MAP[ch] ?? ch
  );
  const slug = transliterated
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

/**
 * Count unique physical stops, deduplicating round-trip return stops that share
 * the same name and ~10 km coordinate cell (matching `computeTripStats`).
 */
export function countUniqueStops(stops: Pick<TripStop, 'name' | 'center'>[]): number {
  if (stops.length === 0) return 0;
  const unique = new Set(
    stops.map(
      (s) => `${s.name.trim().toLowerCase()}@${s.center.lat.toFixed(1)},${s.center.lng.toFixed(1)}`
    )
  );
  return unique.size || stops.length;
}
