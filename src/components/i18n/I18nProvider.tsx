'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_LOCALE,
  detectBrowserLocale,
  getMessages,
  getStoredLocale,
  storeLocale,
  type Locale,
  type Messages,
} from '@/lib/i18n';

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: Messages;
}

const I18nContext = createContext<I18nContextValue>({
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
  t: getMessages(DEFAULT_LOCALE),
});

export function I18nProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: Locale;
  children: ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  // Respect explicit stored preference first, otherwise follow the client browser's language
  useEffect(() => {
    const stored = getStoredLocale();
    const resolved = stored ?? detectBrowserLocale();
    if (resolved !== locale) {
      setLocaleState(resolved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep <html lang>, document title, and meta description synchronized with the active locale
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const msgs = getMessages(locale);
    document.documentElement.lang = locale;
    document.title = msgs.meta.title;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', msgs.meta.description);
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    storeLocale(next);
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t: getMessages(locale),
    }),
    [locale, setLocale]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
