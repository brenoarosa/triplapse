import type { TransportMode } from '@/types/trip';

export interface ParsedQuickStop {
  name: string;
  startDateIso: string | null; // YYYY-MM-DD
  endDateIso: string | null;   // YYYY-MM-DD
  transportMode?: TransportMode;
}

/**
 * Convert destination date-only bounds ("YYYY-MM-DD") into UTC epoch ms aligned to
 * the destination's approximate local timezone (15° longitude ≈ 1 hour UTC offset).
 * Ensures morning photos in e.g. Japan (+09:00) match their local calendar day.
 */
export function dateIsoToLocalRangeMs(
  startDateIso: string,
  endDateIso: string,
  lng: number
): { startMs: number; endMs: number } {
  const approxOffsetHours = Math.max(-12, Math.min(14, Math.round(lng / 15)));
  const offsetMs = approxOffsetHours * 3600_000;
  const startUtcMidnight = Date.parse(`${startDateIso}T00:00:00Z`);
  const endUtcEndOfDay = Date.parse(`${endDateIso}T23:59:59.999Z`);
  return {
    startMs: startUtcMidnight - offsetMs,
    endMs: endUtcEndOfDay - offsetMs,
  };
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseTransportHint(text: string): { cleaned: string; mode?: TransportMode } {
  const match = text.match(/\(([^)]+)\)\s*$/);
  if (!match) return { cleaned: text.trim() };
  const hint = match[1].toLowerCase();
  let mode: TransportMode | undefined;
  if (hint.includes('fly') || hint.includes('flight') || hint.includes('plane')) mode = 'flight';
  else if (hint.includes('train') || hint.includes('rail') || hint.includes('shinkansen')) mode = 'train';
  else if (hint.includes('car') || hint.includes('drive') || hint.includes('road')) mode = 'car';
  else if (hint.includes('ferry') || hint.includes('boat') || hint.includes('ship')) mode = 'ferry';
  else if (hint.includes('bus') || hint.includes('coach')) mode = 'bus';
  else if (hint.includes('walk') || hint.includes('hike')) mode = 'walk';
  return {
    cleaned: text.slice(0, match.index).trim(),
    mode,
  };
}

/**
 * Parse freeform pasteable itineraries such as:
 *   "Oct 10-12 Tokyo\nOct 13-14 Hakone (train)\nOct 15-17 Kyoto (train)"
 *   "Oct 10-13 Rome, Oct 13-15 Florence (train), Oct 15-18 Venice"
 *   "2025-10-10 to 2025-10-12 Tokyo"
 */
export function parseQuickItineraryText(
  text: string,
  defaultYear = new Date().getFullYear()
): ParsedQuickStop[] {
  const rawSegments = text
    .split(/\r?\n|;|(?<=,\s*)(?=(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|\d{4}-))/i)
    .flatMap((line) => {
      // Also split single-line comma-separated entries like "Oct 10-12 Tokyo, Oct 13-14 Hakone"
      if (
        !line.includes('\n') &&
        /,\s*(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d|\d{4}-\d{2}-\d{2})/i.test(
          line
        )
      ) {
        return line.split(
          /,\s*(?=(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d|\d{4}-\d{2}-\d{2}))/i
        );
      }
      return [line];
    })
    .map((s) => s.trim())
    .filter(Boolean);

  const parsed: ParsedQuickStop[] = [];

  for (const raw of rawSegments) {
    const { cleaned, mode } = parseTransportHint(raw);

    // Pattern 1: ISO dates "2025-10-10 to 2025-10-12 Tokyo" or "2025-10-10 - 2025-10-12: Tokyo"
    const isoMatch = cleaned.match(
      /^(\d{4}-\d{2}-\d{2})(?:\s*(?:to|-|–|—)\s*(\d{4}-\d{2}-\d{2}))?[\s:,-]+(.+)$/i
    );
    if (isoMatch) {
      parsed.push({
        startDateIso: isoMatch[1],
        endDateIso: isoMatch[2] ?? isoMatch[1],
        name: isoMatch[3].trim(),
        transportMode: mode,
      });
      continue;
    }

    // Pattern 2: "Oct 10-12 Tokyo" or "Oct 10 - Nov 2, 2025 Tokyo"
    const monMatch = cleaned.match(
      /^([A-Za-z]+)\s+(\d{1,2})(?:\s*(?:to|-|–|—)\s*(?:([A-Za-z]+)\s+)?(\d{1,2}))?(?:,?\s*(\d{4}))?[\s:,-]+(.+)$/i
    );
    if (monMatch) {
      const m1 = MONTHS[monMatch[1].toLowerCase()];
      if (m1) {
        const d1 = parseInt(monMatch[2], 10);
        const m2 = monMatch[3] ? (MONTHS[monMatch[3].toLowerCase()] ?? m1) : m1;
        const d2 = monMatch[4] ? parseInt(monMatch[4], 10) : d1;
        const year = monMatch[5] ? parseInt(monMatch[5], 10) : defaultYear;
        parsed.push({
          startDateIso: `${year}-${pad2(m1)}-${pad2(d1)}`,
          endDateIso: `${year}-${pad2(m2)}-${pad2(d2)}`,
          name: monMatch[6].trim(),
          transportMode: mode,
        });
        continue;
      }
    }

    // Fallback: plain place name without explicit dates
    parsed.push({
      startDateIso: null,
      endDateIso: null,
      name: cleaned.replace(/^[-•*\d.)\s]+/, '').trim(),
      transportMode: mode,
    });
  }

  return parsed.filter((s) => s.name.length > 0);
}
