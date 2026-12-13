import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from './types';

export const LOCALE_STORAGE_KEY = 'triplapse-locale';

/**
 * Map any BCP-47 language tag (e.g. "pt-BR", "pt", "es-AR", "fr-CA", "en-GB")
 * onto one of Triplapse's supported locales, or null if unsupported.
 */
export function matchSupportedLocale(tag: string | null | undefined): Locale | null {
  if (!tag) return null;
  const cleaned = tag.trim().toLowerCase().replace(/_/g, '-');
  if (!cleaned) return null;

  if (cleaned === 'pt-br' || cleaned === 'pt' || cleaned.startsWith('pt-')) {
    return 'pt-BR';
  }
  if (cleaned === 'es' || cleaned.startsWith('es-')) {
    return 'es';
  }
  if (cleaned === 'fr' || cleaned.startsWith('fr-')) {
    return 'fr';
  }
  if (cleaned === 'en' || cleaned.startsWith('en-')) {
    return 'en';
  }
  return null;
}

/**
 * Resolve the highest-priority supported locale from an ordered preference list.
 */
export function resolveLocaleFromList(
  languages: readonly (string | null | undefined)[] | null | undefined
): Locale {
  if (!languages || languages.length === 0) return DEFAULT_LOCALE;
  for (const tag of languages) {
    const matched = matchSupportedLocale(tag);
    if (matched) return matched;
  }
  return DEFAULT_LOCALE;
}

/**
 * Parse an HTTP `Accept-Language` header (e.g. "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7")
 * honoring quality (`q`) weights and resolve the best supported locale.
 */
export function parseAcceptLanguageHeader(header: string | null | undefined): Locale {
  if (!header) return DEFAULT_LOCALE;

  const ranked = header
    .split(',')
    .map((part, idx) => {
      const [rawTag, ...params] = part.trim().split(';');
      let q = 1;
      for (const param of params) {
        const [k, v] = param.trim().split('=');
        if (k === 'q' && v) {
          const parsed = Number.parseFloat(v);
          if (Number.isFinite(parsed)) q = parsed;
        }
      }
      return { tag: rawTag.trim(), q, idx };
    })
    .filter((entry) => entry.tag.length > 0 && entry.q > 0)
    .sort((a, b) => b.q - a.q || a.idx - b.idx);

  return resolveLocaleFromList(ranked.map((r) => r.tag));
}

/**
 * Detect the preferred locale from the client browser (`navigator.languages` / `navigator.language`).
 */
export function detectBrowserLocale(): Locale {
  if (typeof navigator === 'undefined') return DEFAULT_LOCALE;
  const list: string[] = [];
  if (Array.isArray(navigator.languages)) {
    list.push(...navigator.languages);
  }
  if (navigator.language) {
    list.push(navigator.language);
  }
  return resolveLocaleFromList(list);
}

/**
 * Read any explicit user language override stored in `localStorage`.
 */
export function getStoredLocale(): Locale | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (raw && (SUPPORTED_LOCALES as readonly string[]).includes(raw)) {
      return raw as Locale;
    }
  } catch {
    // Ignore storage access errors (private browsing / sandboxed iframes)
  }
  return null;
}

/**
 * Persist an explicit user language selection in `localStorage`.
 */
export function storeLocale(locale: Locale): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage write errors
  }
}
