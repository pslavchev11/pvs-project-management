/**
 * The only bridge between the page and main: `window.ppm = { invoke, on }`.
 *
 * Thin on purpose. It never exposes ipcRenderer or the IpcRendererEvent (whose `sender` is ipcRenderer), only
 * forwards contract names under the `ppm:` prefix, and leaves validation to main (input) and the contract (types).
 * Runs sandboxed, so it bundles to one CommonJS file and imports nothing but electron.
 */
import { contextBridge, type IpcRendererEvent, ipcRenderer } from 'electron';
import type { PpmBridge } from '../shared/api';
import { EVENT_PREFIX, INVOKE_PREFIX, isWellFormedName } from '../shared/ipc-channels';
import { BOOT_CHANNEL, DEFAULT_THEME_PREFERENCE, isThemePreference, type ThemePreference } from '../shared/theme';

/** One synchronous round trip before the page's scripts run, so public/theme-boot.js can theme the first paint. */
function readInitialTheme(): ThemePreference {
  try {
    const boot: unknown = ipcRenderer.sendSync(BOOT_CHANNEL);
    const theme = typeof boot === 'object' && boot !== null ? (boot as { theme?: unknown }).theme : undefined;
    return isThemePreference(theme) ? theme : DEFAULT_THEME_PREFERENCE;
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

const bridge: PpmBridge = {
  initialTheme: readInitialTheme(),
  invoke(channel, input) {
    if (!isWellFormedName(channel)) return Promise.reject(new Error(`bad channel name: ${String(channel)}`));
    return ipcRenderer.invoke(`${INVOKE_PREFIX}${channel}`, input);
  },
  on(event, listener) {
    if (!isWellFormedName(event)) throw new Error(`bad event name: ${String(event)}`);
    if (typeof listener !== 'function') throw new Error('listener must be a function');
    const channel = `${EVENT_PREFIX}${event}`;
    const wrapped = (_e: IpcRendererEvent, payload: unknown) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => {
      ipcRenderer.removeListener(channel, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld('ppm', bridge);
