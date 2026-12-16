import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { configureNativeStatusBar } from '../utils/platform';

export type ThemePreference = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'vocabclash_theme_v1';

export const DAYBREAK_THEME_COLOR = '#FFFFFF';
export const DARK_THEME_COLOR = '#020617';

export function isValidThemePreference(value: unknown): value is ThemePreference {
  return value === 'dark' || value === 'light' || value === 'system';
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export function readStoredThemePreference(
  storage?: Pick<Storage, 'getItem'> | null
): ThemePreference {
  try {
    const store = storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
    if (!store) return 'light';
    const raw = store.getItem(THEME_STORAGE_KEY);
    if (isValidThemePreference(raw)) {
      return raw;
    }
  } catch {
    // Storage unavailable (e.g. private browsing / restricted iframe)
  }
  // Default to Day mode for first-time visitors
  return 'light';
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark?: boolean
): ResolvedTheme {
  if (preference === 'light') return 'light';
  if (preference === 'dark') return 'dark';
  const prefersDark =
    typeof systemPrefersDark === 'boolean' ? systemPrefersDark : getSystemPrefersDark();
  return prefersDark ? 'dark' : 'light';
}

export function applyThemeToDocument(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isDark = resolved === 'dark';

  root.classList.toggle('dark', isDark);
  root.setAttribute('data-theme', resolved);
  root.style.colorScheme = resolved;

  const themeColor = isDark ? DARK_THEME_COLOR : DAYBREAK_THEME_COLOR;
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', themeColor);
  }
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (colorSchemeMeta) {
    colorSchemeMeta.setAttribute('content', resolved);
  }
}

export interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  isLight: boolean;
  setTheme: (next: ThemePreference) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemePreference>(() => readStoredThemePreference());
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => getSystemPrefersDark());

  const resolvedTheme: ResolvedTheme = useMemo(
    () => resolveTheme(theme, systemPrefersDark),
    [theme, systemPrefersDark]
  );

  // Sync DOM attributes, meta theme-color, and Capacitor Android native status bar
  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
    configureNativeStatusBar(resolvedTheme).catch(() => {});
  }, [resolvedTheme]);

  // Listen to OS color-scheme changes when preference is 'system'
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };
    setSystemPrefersDark(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    // Safari < 14 fallback
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, []);

  // Sync preference across browser tabs
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY && isValidThemePreference(event.newValue)) {
        setThemeState(event.newValue);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      }
    } catch {
      // Non-fatal if storage is blocked
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
  }, [resolvedTheme, setTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      resolvedTheme,
      isDark: resolvedTheme === 'dark',
      isLight: resolvedTheme === 'light',
      setTheme,
      toggleTheme,
    }),
    [theme, resolvedTheme, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    // Safe fallback if a standalone/preview component renders outside ThemeProvider
    return {
      theme: 'light',
      resolvedTheme: 'light',
      isDark: false,
      isLight: true,
      setTheme: () => {},
      toggleTheme: () => {},
    };
  }
  return ctx;
}
