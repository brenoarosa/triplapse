import { parseIsoDateToUtcMs } from '@/lib/utils/trip-format';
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

// Month names & abbreviations across EN, PT-BR, ES, FR, DE, and IT (accent-stripped keys)
const MONTHS: Record<string, number> = {
  // January
  jan: 1, january: 1, janeiro: 1, ene: 1, enero: 1, janv: 1, janvier: 1, januar: 1, janner: 1, gen: 1, genn: 1, gennaio: 1,
  // February
  feb: 2, february: 2, fev: 2, fevereiro: 2, febrero: 2, fevr: 2, fevrier: 2, februar: 2, febbr: 2, febbraio: 2,
  // March
  mar: 3, march: 3, marco: 3, marzo: 3, mars: 3, marz: 3,
  // April
  apr: 4, april: 4, abr: 4, abril: 4, avr: 4, avril: 4, aprile: 4,
  // May
  may: 5, mai: 5, maio: 5, mayo: 5, mag: 5, maggio: 5,
  // June
  jun: 6, june: 6, junho: 6, junio: 6, juin: 6, juni: 6, giu: 6, giugno: 6,
  // July
  jul: 7, july: 7, julho: 7, julio: 7, juil: 7, juillet: 7, juli: 7, lug: 7, luglio: 7,
  // August
  aug: 8, august: 8, ago: 8, agosto: 8, aout: 8,
  // September
  sep: 9, sept: 9, september: 9, set: 9, setembro: 9, septiembre: 9, septembre: 9, sett: 9, settembre: 9,
  // October
  oct: 10, october: 10, out: 10, outubro: 10, octubre: 10, octobre: 10, okt: 10, oktober: 10, ott: 10, ottobre: 10,
  // November
  nov: 11, november: 11, novembro: 11, noviembre: 11, novembre: 11,
  // December
  dec: 12, december: 12, dez: 12, dezembro: 12, dic: 12, diciembre: 12, decembre: 12, dezember: 12, dicembre: 12,
};

function lookupMonth(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  return MONTHS[normalizeToken(raw)];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function hasWord(hint: string, words: string[]): boolean {
  return new RegExp(`\\b(?:${words.join('|')})\\b`, 'i').test(hint);
}

function parseTransportHint(text: string): { cleaned: string; mode?: TransportMode } {
  const match = text.match(/\(([^)]+)\)\s*$/);
  if (!match) return { cleaned: text.trim() };

  const hint = normalizeToken(match[1]).replace(/[^a-z0-9]+/g, ' ').trim();
  let mode: TransportMode | undefined;

  if (
    hasWord(hint, [
      'fly',
      'flight',
      'plane',
      'airplane',
      'air',
      'voo',
      'aviao',
      'vuelo',
      'avion',
      'vol',
      'flug',
      'fliegen',
      'flugzeug',
      'volo',
      'aereo',
    ])
  ) {
    mode = 'flight';
  } else if (
    hasWord(hint, [
      'train',
      'rail',
      'shinkansen',
      'trem',
      'tren',
      'tgv',
      'ferrovia',
      'zug',
      'bahn',
      'eisenbahn',
      'treno',
    ])
  ) {
    mode = 'train';
  } else if (
    hasWord(hint, [
      'car',
      'drive',
      'driving',
      'road',
      'roadtrip',
      'carro',
      'coche',
      'auto',
      'voiture',
      'wagen',
      'pkw',
      'macchina',
    ])
  ) {
    mode = 'car';
  } else if (
    hasWord(hint, [
      'ferry',
      'ferri',
      'boat',
      'ship',
      'balsa',
      'barco',
      'bateau',
      'navire',
      'fahre',
      'faehre',
      'schiff',
      'traghetto',
      'nave',
    ])
  ) {
    mode = 'ferry';
  } else if (
    hasWord(hint, [
      'bus',
      'coach',
      'onibus',
      'autobus',
      'autocar',
      'fernbus',
      'reisebus',
      'pullman',
      'autocarro',
      'corriera',
    ])
  ) {
    mode = 'bus';
  } else if (
    hasWord(hint, [
      'walk',
      'walking',
      'hike',
      'hiking',
      'foot',
      'a pe',
      'caminhada',
      'caminhando',
      'caminar',
      'a pie',
      'pied',
      'a pied',
      'marche',
      'zu fuss',
      'wandern',
      'a piedi',
      'camminata',
    ])
  ) {
    mode = 'walk';
  }

  // Only strip trailing (...) when it matched a transport hint; preserve geographic qualifiers like "(Chile)"
  if (!mode) {
    return { cleaned: text.trim() };
  }

  return {
    cleaned: text.slice(0, match.index).trim(),
    mode,
  };
}

const MONTH_PREFIX_PATTERN =
  '(?:jan(?:uary|eiro|vier|uar|v)?|j[aä]n(?:ner)?|gen(?:naio|n)?|ene(?:ro)?|' +
  'feb(?:ruary|rero|ruar|braio|br)?|f[eé]v(?:rier|ereiro|r)?|' +
  'mar(?:ch|zo|s|[cç]o)?|m[aä]rz?|' +
  'apr(?:il|ile)?|abr(?:il)?|avr(?:il)?|' +
  'mayo?|maio?|maggio|mag|' +
  'jun(?:e|ho|io|i)?|juin|giu(?:gno)?|' +
  'jul(?:y|ho|io|i)?|juil(?:let)?|lug(?:lio)?|' +
  'aug(?:ust)?|ago(?:sto)?|ao[uû]t|' +
  'sep(?:t(?:ember|iembre|embre)?)?|set(?:tembre|embro|t)?|' +
  'oct(?:ober|ubre|obre)?|out(?:ubro)?|okt(?:ober)?|ott(?:obre)?|' +
  'nov(?:ember|embro|iembre|embre)?|' +
  'd[eé]c(?:ember|embre)?|dez(?:ember|embro)?|dic(?:iembre|embre)?)\\.?';

const COMMA_SPLIT_RE = new RegExp(
  `,\\s*(?=(?:[-•*]|\\d{1,2}[.)])?\\s*(?:\\d{4}-\\d{2}-\\d{2}|${MONTH_PREFIX_PATTERN}\\s+\\d{1,2}(?!\\d)|\\d{1,2}(?!\\d)\\.?(?:st|nd|rd|th|er|º|ª)?\\s*(?:(?:de\\s+)?${MONTH_PREFIX_PATTERN}|(?:[-–—]|to|a|au|al|bis)\\s*\\d{1,2}(?!\\d))))`,
  'i'
);

const DATE_FOLLOWING_LIST_NUM_RE = new RegExp(
  `^(?:\\d{4}-\\d{2}-\\d{2}|${MONTH_PREFIX_PATTERN}\\s+\\d{1,2}(?!\\d)|\\d{1,2}(?!\\d)\\.?(?:st|nd|rd|th|er|º|ª)?\\s*(?:(?:de\\s+)?${MONTH_PREFIX_PATTERN}|(?:[-–—]|to|a|au|al|bis)\\s*\\d{1,2}(?!\\d)))`,
  'i'
);

function stripLeadingListMarker(text: string): string {
  let out = text.replace(/^(?:[-•*]|\d{1,2}\))\s+/, '').trim();
  const numberedDotMatch = out.match(/^\d{1,2}\.\s+(.+)$/);
  if (numberedDotMatch) {
    const rest = numberedDotMatch[1].trim();
    if (DATE_FOLLOWING_LIST_NUM_RE.test(rest)) {
      out = rest;
    }
  }
  return out;
}

function isValidCalendarDateIso(dateIso: string): boolean {
  return Number.isFinite(parseIsoDateToUtcMs(dateIso));
}

function resolveRangeYears(
  explicitStartYear: string | undefined,
  explicitEndYear: string | undefined,
  startMonth: number,
  endMonth: number,
  isRange: boolean,
  defaultYear: number
): { startYear: number; endYear: number } {
  if (explicitStartYear && explicitEndYear) {
    return {
      startYear: parseInt(explicitStartYear, 10),
      endYear: parseInt(explicitEndYear, 10),
    };
  }
  if (explicitStartYear) {
    const startYear = parseInt(explicitStartYear, 10);
    return {
      startYear,
      endYear: isRange && endMonth < startMonth ? startYear + 1 : startYear,
    };
  }
  if (explicitEndYear) {
    const endYear = parseInt(explicitEndYear, 10);
    return {
      startYear: isRange && endMonth < startMonth ? endYear - 1 : endYear,
      endYear,
    };
  }
  return {
    startYear: defaultYear,
    endYear: isRange && endMonth < startMonth ? defaultYear + 1 : defaultYear,
  };
}

/**
 * Parse freeform pasteable itineraries in EN, PT-BR, ES, FR, DE, or IT such as:
 *   "Oct 10-12 Tokyo\nOct 13-14 Hakone (train)"
 *   "Out 10-12 Tóquio\nOut 13-14 Hakone (trem)"
 *   "19-21 Juin Rome\n12-13 Out Ushuaia (voo)"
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
    const { cleaned: hintCleaned, mode } = parseTransportHint(raw);
    const cleaned = stripLeadingListMarker(hintCleaned);

    // Pattern 1: ISO dates "2025-10-10 to 2025-10-12 Tokyo" or "2025-10-10 - 2025-10-12: Tokyo"
    const isoMatch = cleaned.match(
      /^(\d{4}-\d{2}-\d{2})(?:\s*(?:to|a|au|al|bis|-|–|—)\s*(\d{4}-\d{2}-\d{2}))?[\s:,\-–—·|]+(.+)$/i
    );
    if (isoMatch) {
      const startDateIso = isoMatch[1];
      const endDateIso = isoMatch[2] ?? isoMatch[1];
      const valid = isValidCalendarDateIso(startDateIso) && isValidCalendarDateIso(endDateIso);
      parsed.push({
        startDateIso: valid ? startDateIso : null,
        endDateIso: valid ? endDateIso : null,
        name: isoMatch[3].trim(),
        transportMode: mode,
      });
      continue;
    }

    // Pattern 2: Month-first "Oct 10-12 Tokyo" / "Out 10-12 Tóquio" / "Dec 30, 2025 - Jan 2, 2026 Tokyo"
    const monMatch = cleaned.match(
      /^([\p{L}]+)\.?\s+(\d{1,2})(?:st|nd|rd|th|er|º|ª)?(?:(?:,?\s*(\d{4}))?\s*(?:to|a|au|al|bis|-|–|—)\s*(?:([\p{L}]+)\.?\s+)?(\d{1,2})(?:st|nd|rd|th|er|º|ª)?)?(?:,?\s*(\d{4}))?[\s:,\-–—·|]+(.+)$/iu
    );
    if (monMatch) {
      const m1 = lookupMonth(monMatch[1]);
      const d1 = parseInt(monMatch[2], 10);
      const isRange = Boolean(monMatch[5]);
      const d2 = monMatch[5] ? parseInt(monMatch[5], 10) : d1;
      if (m1 && d1 >= 0 && d2 >= 0) {
        const m2 = monMatch[4] ? (lookupMonth(monMatch[4]) ?? m1) : m1;
        const { startYear, endYear } = resolveRangeYears(
          monMatch[3],
          monMatch[6],
          m1,
          m2,
          isRange,
          defaultYear
        );
        const startDateIso = `${startYear}-${pad2(m1)}-${pad2(d1)}`;
        const endDateIso = `${endYear}-${pad2(m2)}-${pad2(d2)}`;
        const valid = isValidCalendarDateIso(startDateIso) && isValidCalendarDateIso(endDateIso);
        parsed.push({
          startDateIso: valid ? startDateIso : null,
          endDateIso: valid ? endDateIso : null,
          name: monMatch[7].trim(),
          transportMode: mode,
        });
        continue;
      }
    }

    // Pattern 3: Day-first "10-12 oct Tokyo" / "19-21 Juin Rome" / "30 Dec 2025 - 2 Jan 2026 Tokyo" / "10 de out Tóquio"
    const dayFirstMatch = cleaned.match(
      /^(\d{1,2})\.?(?:st|nd|rd|th|er|º|ª)?(?:(?:\s+(?:de\s+)?([\p{L}]+)\.?(?:,?\s*(?:de\s+)?(\d{4}))?)?\s*(?:to|a|au|al|bis|-|–|—)\s*(\d{1,2})\.?(?:st|nd|rd|th|er|º|ª)?)?\s+(?:de\s+)?([\p{L}]+)\.?(?:,?\s*(?:de\s+)?(\d{4}))?[\s:,\-–—·|]+(.+)$/iu
    );
    if (dayFirstMatch) {
      const mEnd = lookupMonth(dayFirstMatch[5]);
      const mStart = dayFirstMatch[2] ? lookupMonth(dayFirstMatch[2]) : mEnd;
      const d1 = parseInt(dayFirstMatch[1], 10);
      const isRange = Boolean(dayFirstMatch[4]);
      const d2 = dayFirstMatch[4] ? parseInt(dayFirstMatch[4], 10) : d1;
      if (mEnd && mStart && d1 >= 0 && d2 >= 0) {
        const { startYear, endYear } = resolveRangeYears(
          dayFirstMatch[3],
          dayFirstMatch[6],
          mStart,
          mEnd,
          isRange,
          defaultYear
        );
        const startDateIso = `${startYear}-${pad2(mStart)}-${pad2(d1)}`;
        const endDateIso = `${endYear}-${pad2(mEnd)}-${pad2(d2)}`;
        const valid = isValidCalendarDateIso(startDateIso) && isValidCalendarDateIso(endDateIso);
        parsed.push({
          startDateIso: valid ? startDateIso : null,
          endDateIso: valid ? endDateIso : null,
          name: dayFirstMatch[7].trim(),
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
