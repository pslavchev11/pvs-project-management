/**
 * Theme preference, shared by main (window background, boot answer), the preload and the renderer.
 * No imports, so the sandboxed preload can bundle it.
 */
export const THEME_PREFERENCES = ['system', 'dark', 'light'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type Theme = Exclude<ThemePreference, 'system'>;

export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system';
export const SETTING_THEME = 'ui.theme';

export const isThemePreference = (v: unknown): v is ThemePreference =>
  typeof v === 'string' && (THEME_PREFERENCES as readonly string[]).includes(v);

/** `system` follows the OS; dark-first, so an OS that says nothing gets dark. */
export const resolveTheme = (preference: ThemePreference, systemPrefersLight: boolean): Theme =>
  preference === 'system' ? (systemPrefersLight ? 'light' : 'dark') : preference;

/** `--color-bg-page` per theme (tokens.css; the design-token test keeps them equal). The window paints it first. */
export const PAGE_BACKGROUND: Record<Theme, string> = { dark: '#060d19', light: '#f5f7fb' };

/** Synchronous preload → main request for what the page needs before first paint. */
export const BOOT_CHANNEL = 'ppm:boot';
export interface BootInfo {
  theme: ThemePreference;
}
