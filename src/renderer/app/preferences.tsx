import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { PpmApi } from '../../shared/api';
import {
  DEFAULT_THEME_PREFERENCE,
  isThemePreference,
  resolveTheme,
  SETTING_THEME,
  type Theme,
  type ThemePreference,
} from '../../shared/theme';
import { setLanguage as applyLanguage, DEFAULT_LANGUAGE, isLanguage, type Language } from '../i18n';

export type { Theme, ThemePreference };
export { SETTING_THEME };
export const SETTING_LANGUAGE = 'ui.language';

interface Preferences {
  language: Language;
  /** What the user chose: system, dark or light. */
  themePreference: ThemePreference;
  /** What is shown: the preference, with `system` resolved against the OS. */
  theme: Theme;
  setLanguage(language: Language): void;
  setThemePreference(preference: ThemePreference): void;
}

const PreferencesContext = createContext<Preferences | null>(null);

const LIGHT_QUERY = '(prefers-color-scheme: light)';
const subscribeSystem = (onChange: () => void) => {
  const mq = window.matchMedia?.(LIGHT_QUERY);
  mq?.addEventListener('change', onChange);
  return () => mq?.removeEventListener('change', onChange);
};
const systemPrefersLight = () => window.matchMedia?.(LIGHT_QUERY).matches ?? false;

/** Same attribute public/theme-boot.js sets before first paint. */
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

const initialPreference = (): ThemePreference => {
  const fromPreload = typeof window !== 'undefined' ? window.ppm?.initialTheme : undefined;
  return isThemePreference(fromPreload) ? fromPreload : DEFAULT_THEME_PREFERENCE;
};

/** Language and theme, stored through `settings.*` so they survive a restart (in Electron). */
export function PreferencesProvider({ api, children }: { api: PpmApi; children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(DEFAULT_LANGUAGE);
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(initialPreference);
  const prefersLight = useSyncExternalStore(subscribeSystem, systemPrefersLight, () => false);
  const theme = resolveTheme(themePreference, prefersLight);
  // Set once the user picks a value, so the stored value loading late never overwrites that choice.
  const languageChosen = useRef(false);
  const themeChosen = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [lang, th] = await Promise.all([
        api.invoke('settings.get', { key: SETTING_LANGUAGE }),
        api.invoke('settings.get', { key: SETTING_THEME }),
      ]);
      if (cancelled) return;
      if (!languageChosen.current && lang.ok && isLanguage(lang.value.value)) setLanguageState(lang.value.value);
      if (!themeChosen.current && th.ok && isThemePreference(th.value.value)) setThemePreferenceState(th.value.value);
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
      languageChosen.current = true;
      setLanguageState(next);
      void api.invoke('settings.set', { key: SETTING_LANGUAGE, value: next });
    },
    [api],
  );
  const setThemePreference = useCallback(
    (next: ThemePreference) => {
      themeChosen.current = true;
      setThemePreferenceState(next);
      void api.invoke('settings.set', { key: SETTING_THEME, value: next });
    },
    [api],
  );

  const value = useMemo(
    () => ({ language, themePreference, theme, setLanguage, setThemePreference }),
    [language, themePreference, theme, setLanguage, setThemePreference],
  );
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
