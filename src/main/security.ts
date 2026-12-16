import { pathToFileURL } from 'node:url';

const parse = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

/**
 * Links the app may hand to the OS browser: GitHub pages and loopback services (worca's UI). Everything else is
 * dropped. `https://github.com.evil.example/` and `http://127.0.0.1.evil.example/` do not pass.
 */
export function isAllowedExternalUrl(url: string): boolean {
  const u = parse(url);
  if (!u || u.username || u.password) return false;
  if (u.protocol === 'https:' && u.hostname === 'github.com') return true;
  if (u.protocol === 'http:' && u.hostname === '127.0.0.1') return true;
  return false;
}

/**
 * Whether `url` is the app's own page. In dev that is the Vite server's origin; packaged it is the index.html file
 * (any hash). Used for navigation guards and to refuse IPC from any other frame.
 */
export function createAppUrlCheck(options: { devServerUrl?: string | undefined; indexHtmlPath: string }) {
  const dev = options.devServerUrl ? parse(options.devServerUrl) : null;
  const indexHref = pathToFileURL(options.indexHtmlPath).href;
  return (url: string | undefined | null): boolean => {
    if (!url) return false;
    const u = parse(url);
    if (!u) return false;
    if (dev) return u.origin === dev.origin;
    u.hash = '';
    u.search = '';
    return u.protocol === 'file:' && u.href === indexHref;
  };
}
