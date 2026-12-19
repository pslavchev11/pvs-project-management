import { useSyncExternalStore } from 'react';

/**
 * Hash routes: they work the same from file:// in Electron and from the Vite server in a browser.
 */
export const ROUTES = [
  { id: 'myTickets', path: '/tickets/mine', labelKey: 'nav.myTickets' },
  { id: 'allTickets', path: '/tickets/all', labelKey: 'nav.allTickets' },
  { id: 'board', path: '/board', labelKey: 'nav.board' },
  { id: 'workflow', path: '/workflow', labelKey: 'nav.workflow' },
  { id: 'settings', path: '/settings', labelKey: 'topbar.settings' },
] as const;

export type RouteId = (typeof ROUTES)[number]['id'];
export type Match = { id: RouteId | 'design'; path: string } | { id: 'notFound'; path: string };

/** Every UI primitive in every state (pages/DesignPage). Dev builds only: not in the nav, not in a packaged app. */
export const DESIGN_PATH = '/design';

export const DEFAULT_PATH = '/board';

/** `#/board` → `/board`; empty → the default page. Trailing slashes and query strings are ignored. */
export function pathFromHash(hash: string): string {
  const raw = hash.replace(/^#/, '').split('?')[0] ?? '';
  const path = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
  return path === '' || path === '/' ? DEFAULT_PATH : path;
}

export function matchPath(path: string, dev: boolean = import.meta.env.DEV): Match {
  if (dev && path === DESIGN_PATH) return { id: 'design', path };
  const route = ROUTES.find((r) => r.path === path);
  return route ? { id: route.id, path } : { id: 'notFound', path };
}

export const href = (path: string) => `#${path}`;

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};

export function useRoute(): Match {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return matchPath(pathFromHash(hash));
}

export function navigate(path: string) {
  window.location.hash = path;
}
