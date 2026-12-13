import { en } from './locales/en';
import { es } from './locales/es';
import { fr } from './locales/fr';
import { ptBR } from './locales/pt-BR';
import { DEFAULT_LOCALE, type Locale, type Messages } from './types';

export * from './detect';
export * from './types';

export const MESSAGES_BY_LOCALE: Record<Locale, Messages> = {
  en,
  'pt-BR': ptBR,
  es,
  fr,
};

export function getMessages(locale: Locale = DEFAULT_LOCALE): Messages {
  return MESSAGES_BY_LOCALE[locale] ?? en;
}

export function getIntlLocale(locale: Locale = DEFAULT_LOCALE): string {
  switch (locale) {
    case 'pt-BR':
      return 'pt-BR';
    case 'es':
      return 'es-ES';
    case 'fr':
      return 'fr-FR';
    default:
      return 'en-US';
  }
}

export function formatNumber(value: number, locale: Locale = DEFAULT_LOCALE): string {
  return new Intl.NumberFormat(getIntlLocale(locale)).format(value);
}
