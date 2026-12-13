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

function normalizeToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.$/, '')
    .trim()
    .toLowerCase();
}

// Month names & abbreviations across EN, PT-BR, ES, and FR (accent-stripped keys)
const MONTHS: Record<string, number> = {
  // January
  jan: 1, january: 1, janeiro: 1, ene: 1, enero: 1, janv: 1, janvier: 1,
  // February
  feb: 2, february: 2, fev: 2, fevereiro: 2, febrero: 2, fevr: 2, fevrier: 2,
  // March
  mar: 3, march: 3, marco: 3, marzo: 3, mars: 3,
  // April
  apr: 4, april: 4, abr: 4, abril: 4, avr: 4, avril: 4,
  // May
  may: 5, mai: 5, maio: 5, mayo: 5,
  // June
  jun: 6, june: 6, junho: 6, junio: 6, juin: 6,
  // July
  jul: 7, july: 7, julho: 7, julio: 7, juil: 7, juillet: 7,
  // August
  aug: 8, august: 8, ago: 8, agosto: 8, aout: 8,
  // September
  sep: 9, sept: 9, september: 9, set: 9, setembro: 9, septiembre: 9, septembre: 9,
  // October
  oct: 10, october: 10, out: 10, outubro: 10, octubre: 10, octobre: 10,
  // November
  nov: 11, november: 11, novembro: 11, noviembre: 11, novembre: 11,
  // December
  dec: 12, december: 12, dez: 12, dezembro: 12, dic: 12, diciembre: 12, decembre: 12,
};

function lookupMonth(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  return MONTHS[normalizeToken(raw)];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseTransportHint(text: string): { cleaned: string; mode?: TransportMode } {
  const match = text.match(/\(([^)]+)\)\s*$/);
  if (!match) return { cleaned: text.trim() };
  const hint = normalizeToken(match[1]);
  let mode: TransportMode | undefined;
  if (
    hint.includes('fly') ||
    hint.includes('flight') ||
    hint.includes('plane') ||
    hint.includes('voo') ||
    hint.includes('aviao') ||
    hint.includes('vuelo') ||
    hint.includes('avion') ||
    hint === 'vol'
  ) {
    mode = 'flight';
  } else if (
    hint.includes('train') ||
    hint.includes('rail') ||
    hint.includes('shinkansen') ||
    hint.includes('trem') ||
    hint.includes('tren') ||
    hint.includes('tgv')
  ) {
    mode = 'train';
  } else if (
    hint.includes('car') ||
    hint.includes('drive') ||
    hint.includes('road') ||
    hint.includes('carro') ||
    hint.includes('coche') ||
    hint.includes('auto') ||
    hint.includes('voiture')
  ) {
    mode = 'car';
  } else if (
    hint.includes('ferry') ||
    hint.includes('ferri') ||
    hint.includes('boat') ||
    hint.includes('ship') ||
    hint.includes('balsa') ||
    hint.includes('barco') ||
    hint.includes('bateau')
  ) {
    mode = 'ferry';
  } else if (
    hint.includes('bus') ||
    hint.includes('coach') ||
    hint.includes('onibus') ||
    hint.includes('autobus')
  ) {
    mode = 'bus';
  } else if (
    hint.includes('walk') ||
    hint.includes('hike') ||
    hint.includes('a pe') ||
    hint.includes('caminh') ||
    hint.includes('a pie') ||
    hint.includes('caminar') ||
    hint.includes('pied') ||
    hint.includes('marche')
  ) {
    mode = 'walk';
  }
  return {
    cleaned: text.slice(0, match.index).trim(),
    mode,
  };
}

const MONTH_PREFIX_PATTERN =
  '(?:jan(?:uary|eiro|v|vier)?|ene(?:ro)?|feb(?:ruary|rero)?|f[eé]v(?:r|rier|ereiro)?|mar(?:ch|zo|s|ço)?|apr(?:il)?|abr(?:il)?|avr(?:il)?|mayo?|maio?|jun(?:e|ho|io)?|juin|jul(?:y|ho|io)?|juil(?:let)?|aug(?:ust)?|ago(?:sto)?|ao[uû]t|sep(?:t(?:ember|iembre|embre)?)?|set(?:embro)?|oct(?:ober|ubre|obre)?|out(?:ubro)?|nov(?:ember|embro|iembre|embre)?|d[eé]c(?:ember|embre)?|dez(?:embro)?|dic(?:iembre)?)\\.?';

const COMMA_SPLIT_RE = new RegExp(
  `,\\s*(?=(?:${MONTH_PREFIX_PATTERN}\\s+\\d|\\d{1,2}\\s*(?:[-–—]|to|a|au)\\s*\\d{1,2}\\s+${MONTH_PREFIX_PATTERN}|\\d{4}-\\d{2}-\\d{2}))`,
  'i'
);

/**
 * Parse freeform pasteable itineraries in EN, PT-BR, ES, or FR such as:
 *   "Oct 10-12 Tokyo\nOct 13-14 Hakone (train)"
 *   "Out 10-12 Tóquio\nOut 13-14 Hakone (trem)"
 *   "10-12 oct Tokyo\n13-14 oct Hakone (train)"
 *   "2025-10-10 to 2025-10-12 Tokyo"
 */
export function parseQuickItineraryText(
  text: string,
  defaultYear = new Date().getFullYear()
): ParsedQuickStop[] {
  const rawSegments = text
    .split(/\r?\n|;/)
    .flatMap((line) => {
      if (!line.includes('\n') && COMMA_SPLIT_RE.test(line)) {
        return line.split(COMMA_SPLIT_RE);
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
      /^(\d{4}-\d{2}-\d{2})(?:\s*(?:to|a|au|-|–|—)\s*(\d{4}-\d{2}-\d{2}))?[\s:,-]+(.+)$/i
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

    // Pattern 2: Month-first "Oct 10-12 Tokyo" / "Out 10-12 Tóquio" / "Oct 10 - Nov 2, 2025 Tokyo"
    const monMatch = cleaned.match(
      /^([\p{L}]+)\.?\s+(\d{1,2})(?:\s*(?:to|a|au|-|–|—)\s*(?:([\p{L}]+)\.?\s+)?(\d{1,2}))?(?:,?\s*(\d{4}))?[\s:,-]+(.+)$/iu
    );
    if (monMatch) {
      const m1 = lookupMonth(monMatch[1]);
      if (m1) {
        const d1 = parseInt(monMatch[2], 10);
        const m2 = monMatch[3] ? (lookupMonth(monMatch[3]) ?? m1) : m1;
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

    // Pattern 3: Day-first "10-12 oct Tokyo" / "10-12 out Tóquio" / "10 oct - 14 oct 2025 Tokyo"
    const dayFirstMatch = cleaned.match(
      /^(\d{1,2})(?:\s+(?:de\s+)?([\p{L}]+)\.?)?(?:\s*(?:to|a|au|-|–|—)\s*(\d{1,2}))?\s+(?:de\s+)?([\p{L}]+)\.?(?:,?\s*(\d{4}))?[\s:,-]+(.+)$/iu
    );
    if (dayFirstMatch) {
      const mEnd = lookupMonth(dayFirstMatch[4]);
      const mStart = dayFirstMatch[2] ? lookupMonth(dayFirstMatch[2]) : mEnd;
      if (mEnd && mStart) {
        const d1 = parseInt(dayFirstMatch[1], 10);
        const d2 = dayFirstMatch[3] ? parseInt(dayFirstMatch[3], 10) : d1;
        const year = dayFirstMatch[5] ? parseInt(dayFirstMatch[5], 10) : defaultYear;
        parsed.push({
          startDateIso: `${year}-${pad2(mStart)}-${pad2(d1)}`,
          endDateIso: `${year}-${pad2(mEnd)}-${pad2(d2)}`,
          name: dayFirstMatch[6].trim(),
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
