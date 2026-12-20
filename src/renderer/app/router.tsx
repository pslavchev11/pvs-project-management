import { useSyncExternalStore } from 'react';

/**
 * Hash routes: they work the same from file:// in Electron and from the Vite server in a browser. The part after `?`
 * carries page state that must survive a reload: board filters, and `ticket=TRV-12`, which opens the ticket drawer
 * over any page.
 */
export const ROUTES = [
  { id: 'myTickets', path: '/tickets/mine', labelKey: 'nav.myTickets' },
  { id: 'allTickets', path: '/tickets/all', labelKey: 'nav.allTickets' },
  { id: 'board', path: '/board', labelKey: 'nav.board' },
  { id: 'backlog', path: '/board/backlog', labelKey: 'board.tabs.backlog' },
  { id: 'workflow', path: '/workflow', labelKey: 'nav.workflow' },
  { id: 'settings', path: '/settings', labelKey: 'topbar.settings' },
] as const;

export type RouteId = (typeof ROUTES)[number]['id'];
export type Match = { id: RouteId | 'design'; path: string } | { id: 'notFound'; path: string };

/** Top-bar items, left to right. The Backlog sub-tab belongs to Board; Settings is the gear. */
export const NAV_IDS = ['myTickets', 'allTickets', 'board', 'workflow'] as const satisfies readonly RouteId[];
/** The top-bar item a page highlights. */
export const navIdOf = (id: Match['id']): Match['id'] => (id === 'backlog' ? 'board' : id);

/** Every UI primitive in every state (pages/DesignPage). Dev builds only: not in the nav, not in a packaged app. */
export const DESIGN_PATH = '/design';

export const DEFAULT_PATH = '/board';

/** `#/board` → `/board`; empty → the default page. Trailing slashes and query strings are ignored. */
export function pathFromHash(hash: string): string {
  const raw = hash.replace(/^#/, '').split('?')[0] ?? '';
  const path = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
  return path === '' || path === '/' ? DEFAULT_PATH : path;
}

/** `#/board?type=bug` → `type=bug`. */
export const queryFromHash = (hash: string): string => {
  const i = hash.indexOf('?');
  return i === -1 ? '' : hash.slice(i + 1);
};

export function matchPath(path: string, dev: boolean = import.meta.env.DEV): Match {
  if (dev && path === DESIGN_PATH) return { id: 'design', path };
  const route = ROUTES.find((r) => r.path === path);
  return route ? { id: route.id, path } : { id: 'notFound', path };
}

export const href = (path: string, query?: URLSearchParams | string) => {
  const q = query === undefined ? '' : String(query);
  return q ? `#${path}?${q}` : `#${path}`;
};

/** replaceState does not fire hashchange; this does, for the same listeners. */
const QUERY_EVENT = 'ppm:hashquery';

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  window.addEventListener(QUERY_EVENT, onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    window.removeEventListener(QUERY_EVENT, onChange);
  };
};

const useHash = () => useSyncExternalStore(subscribe, () => window.location.hash);

export function useRoute(): Match {
  return matchPath(pathFromHash(useHash()));
}

/** The current hash query as a string (stable for memo deps); parse it with `new URLSearchParams`. */
export function useHashQuery(): string {
  return queryFromHash(useHash());
}

export function navigate(path: string, query?: URLSearchParams | string) {
  window.location.hash = href(path, query);
}

/**
 * Change the hash query of the current page. `push` adds a history entry (opening a ticket, so Back closes it);
 * the default replaces the current one (filters, so Back leaves the page instead of undoing each filter).
 */
export function updateHashQuery(change: (query: URLSearchParams) => void, options: { push?: boolean } = {}) {
  const hash = window.location.hash;
  const query = new URLSearchParams(queryFromHash(hash));
  change(query);
  const next = href(pathFromHash(hash), query);
  if (next === (hash || '#')) return;
  if (options.push) {
    window.location.hash = next;
    return;
  }
  window.history.replaceState(window.history.state, '', next);
  window.dispatchEvent(new Event(QUERY_EVENT));
}
