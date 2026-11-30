'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  DEFAULT_COLOR_SCHEME,
  getColorScheme,
  isValidColorScheme,
  type ColorSchemeDefinition,
  type ColorSchemeId,
} from '@/lib/theme/color-schemes';

const STORAGE_KEY = 'triplapse.colorScheme';

interface ThemeContextValue {
  schemeId: ColorSchemeId;
  scheme: ColorSchemeDefinition;
  setSchemeId: (id: ColorSchemeId) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  schemeId: DEFAULT_COLOR_SCHEME,
  scheme: getColorScheme(DEFAULT_COLOR_SCHEME),
  setSchemeId: () => {},
});

function applySchemeToDom(id: ColorSchemeId) {
  if (typeof document === 'undefined') return;
  const def = getColorScheme(id);
  const root = document.documentElement;
  root.classList.add('theme-switching');
  root.dataset.scheme = id;
  root.classList.toggle('dark', def.mode === 'dark');
  root.classList.toggle('light', def.mode === 'light');
  // Force synchronous style flush so all transitions snap immediately without mixed-palette frames
  void root.offsetWidth;
  requestAnimationFrame(() => {
    root.classList.remove('theme-switching');
  });
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [schemeId, setSchemeIdState] = useState<ColorSchemeId>(DEFAULT_COLOR_SCHEME);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromQuery = params.get('scheme');
      if (isValidColorScheme(fromQuery)) {
        setSchemeIdState(fromQuery);
        applySchemeToDom(fromQuery);
        return;
      }

      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (isValidColorScheme(stored)) {
        setSchemeIdState(stored);
        applySchemeToDom(stored);
        return;
      }
    } catch {
      // Ignore storage / URL errors in restricted environments
    }
    applySchemeToDom(DEFAULT_COLOR_SCHEME);
  }, []);

  const setSchemeId = useCallback((next: ColorSchemeId) => {
    setSchemeIdState(next);
    applySchemeToDom(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      const url = new URL(window.location.href);
      if (url.searchParams.has('scheme')) {
        url.searchParams.set('scheme', next);
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        schemeId,
        scheme: getColorScheme(schemeId),
        setSchemeId,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useColorScheme() {
  return useContext(ThemeContext);
}
