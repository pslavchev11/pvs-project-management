import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { PpmApi } from '../../shared/api';
import { setLanguage as applyLanguage, DEFAULT_LANGUAGE, isLanguage, type Language } from '../i18n';

export type Theme = 'light' | 'dark';
const isTheme = (v: unknown): v is Theme => v === 'light' || v === 'dark';

export const SETTING_LANGUAGE = 'ui.language';
export const SETTING_THEME = 'ui.theme';

interface Preferences {
  language: Language;
  theme: Theme;
  setLanguage(language: Language): void;
  setTheme(theme: Theme): void;
}

const PreferencesContext = createContext<Preferences | null>(null);

const systemTheme = (): Theme =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

export function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
}

/** Language and theme, stored through `settings.*` so they survive a restart (in Electron). */
export function PreferencesProvider({ api, children }: { api: PpmApi; children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(DEFAULT_LANGUAGE);
  const [theme, setThemeState] = useState<Theme>(systemTheme);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [lang, th] = await Promise.all([
        api.invoke('settings.get', { key: SETTING_LANGUAGE }),
        api.invoke('settings.get', { key: SETTING_THEME }),
      ]);
      if (cancelled) return;
      if (lang.ok && isLanguage(lang.value.value)) setLanguageState(lang.value.value);
      if (th.ok && isTheme(th.value.value)) setThemeState(th.value.value);
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    void applyLanguage(language);
  }, [language]);

  useEffect(() => applyTheme(theme), [theme]);

  const setLanguage = useCallback(
    (next: Language) => {
      setLanguageState(next);
      void api.invoke('settings.set', { key: SETTING_LANGUAGE, value: next });
    },
    [api],
  );
  const setTheme = useCallback(
    (next: Theme) => {
      setThemeState(next);
      void api.invoke('settings.set', { key: SETTING_THEME, value: next });
    },
    [api],
  );

  const value = useMemo(() => ({ language, theme, setLanguage, setTheme }), [language, theme, setLanguage, setTheme]);
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): Preferences {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences outside PreferencesProvider');
  return ctx;
}

const ApiContext = createContext<PpmApi | null>(null);
export const ApiProvider = ApiContext.Provider;
export function useApi(): PpmApi {
  const api = useContext(ApiContext);
  if (!api) throw new Error('useApi outside ApiProvider');
  return api;
}
