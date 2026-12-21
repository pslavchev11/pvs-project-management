/** Shared by main (which opens the link) and the renderer (which only offers allowed links as links). No Node APIs. */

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
