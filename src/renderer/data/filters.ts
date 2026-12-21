/**
 * Board and list filters, kept in the hash query so a reload (or a shared link) keeps them:
 * `#/board?system=…&type=bug&requester=me&owner=none&mine=1`. Defaults are left out of the URL.
 */
import { useCallback, useMemo } from 'react';
import type { Ticket } from '../../shared/api';
import { LOCAL_USER_ID } from '../../shared/workflow/machine';
import { TICKET_TYPES, type TicketType } from '../../shared/workflow/statuses';
import { updateHashQuery, useHashQuery } from '../app/router';

export const ALL = 'all';
/** For system and owner: tickets without one. */
export const NONE = 'none';

export interface Filters {
  /** `all`, `none` or a system id. */
  system: string;
  type: TicketType | typeof ALL;
  /** `all` or a person id. */
  requester: string;
  /** `all`, `none` or a person id. */
  owner: string;
  /** Only tickets where I am the requester or the owner. */
  mine: boolean;
}

export const DEFAULT_FILTERS: Filters = { system: ALL, type: ALL, requester: ALL, owner: ALL, mine: false };

const isType = (v: string | null): v is TicketType => v !== null && (TICKET_TYPES as readonly string[]).includes(v);

export function parseFilters(query: string): Filters {
  const q = new URLSearchParams(query);
  const type = q.get('type');
  return {
    system: q.get('system') || ALL,
    type: isType(type) ? type : ALL,
    requester: q.get('requester') || ALL,
    owner: q.get('owner') || ALL,
    mine: q.get('mine') === '1',
  };
}

/** Write `filters` into `query`, dropping the defaults. Other parameters (`ticket`, …) are kept. */
export function writeFilters(query: URLSearchParams, filters: Filters): void {
  for (const key of ['system', 'type', 'requester', 'owner'] as const) {
    if (filters[key] === ALL) query.delete(key);
    else query.set(key, filters[key]);
  }
  if (filters.mine) query.set('mine', '1');
  else query.delete('mine');
}

export const isFiltered = (f: Filters): boolean =>
  f.system !== ALL || f.type !== ALL || f.requester !== ALL || f.owner !== ALL || f.mine;

/** "Mine" = I am the requester or the owner. */
export const isMine = (t: Pick<Ticket, 'requester' | 'owner'>, me: string = LOCAL_USER_ID): boolean =>
  t.requester === me || t.owner === me;

export function matchesFilters(t: Ticket, f: Filters, me: string = LOCAL_USER_ID): boolean {
  if (f.system !== ALL && (f.system === NONE ? t.systemId !== null : t.systemId !== f.system)) return false;
  if (f.type !== ALL && t.type !== f.type) return false;
  if (f.requester !== ALL && t.requester !== f.requester) return false;
  if (f.owner !== ALL && (f.owner === NONE ? t.owner !== null : t.owner !== f.owner)) return false;
  if (f.mine && !isMine(t, me)) return false;
  return true;
}

/**
 * The filters in the URL, and a setter that replaces the history entry (Back leaves the page rather than undoing
 * each filter). `forced` pins values a page always applies (My tickets: mine).
 */
export function useFilters(forced: Partial<Filters> = {}): [Filters, (change: Partial<Filters>) => void] {
  const query = useHashQuery();
  const forcedKey = JSON.stringify(forced);
  // biome-ignore lint/correctness/useExhaustiveDependencies: forcedKey stands in for `forced`
  const filters = useMemo(() => ({ ...parseFilters(query), ...forced }), [query, forcedKey]);
  const set = useCallback((change: Partial<Filters>) => {
    updateHashQuery((q) => writeFilters(q, { ...parseFilters(q.toString()), ...change }));
  }, []);
  return [filters, set];
}
