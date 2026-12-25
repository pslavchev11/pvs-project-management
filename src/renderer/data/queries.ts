/**
 * TanStack Query over PpmApi: reads are cached queries, writes patch the cache. `tickets.changed` events refetch
 * only the ticket that changed (one `tickets.get`) and patch it into the board list, so a busy agent never makes the
 * board reload as a whole.
 */
import { QueryClient, replaceEqualDeep, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Channel, Output, PpmApi, Request, Ticket, TicketDetails } from '../../shared/api';
import type { PpmError, Result } from '../../shared/result';
import { useApi } from '../app/preferences';

export const keys = {
  spaces: ['spaces'] as const,
  systems: (spaceId: string) => ['systems', spaceId] as const,
  /** Every ticket of a space: the board, the backlog and the lists all read this one. */
  tickets: (spaceId: string) => ['tickets', spaceId] as const,
  ticket: (id: string) => ['ticket', id] as const,
  events: (id: string) => ['events', id] as const,
};

/** A failed call, as a query error: keeps the IPC error code. */
export class ApiError extends Error {
  readonly error: PpmError;
  constructor(error: PpmError) {
    super(error.message);
    this.name = 'ApiError';
    this.error = error;
  }
}

export const unwrap = <T>(r: Result<T>): T => {
  if (!r.ok) throw new ApiError(r.error);
  return r.value;
};

export async function call<C extends Channel>(api: PpmApi, channel: C, input: Request<C>): Promise<Output<C>> {
  return unwrap(await api.invoke(channel, input));
}

/** Reads can overtake each other (a run's event and its ticket's event come together): a newer copy stays. */
const newestTicket = (cached: unknown, read: unknown): unknown => {
  const [before, after] = [cached as TicketDetails | undefined, read as TicketDetails];
  return before && before.ticket.version > after.ticket.version ? before : replaceEqualDeep(before, after);
};

export function createQueryClient(): QueryClient {
  const qc = new QueryClient({
    defaultOptions: {
      // Local IPC: a failure is a real answer (NOT_FOUND, …), not a flaky network, so it is not retried. Events keep
      // the cache fresh, so window focus does not refetch.
      queries: { retry: false, refetchOnWindowFocus: false, staleTime: 60_000 },
      mutations: { retry: false },
    },
  });
  qc.setQueryDefaults(['ticket'], { structuralSharing: newestTicket });
  return qc;
}

// --- reads ----------------------------------------------------------------------------------------------------

export function useSpaces() {
  const api = useApi();
  return useQuery({ queryKey: keys.spaces, queryFn: () => call(api, 'spaces.list', null) });
}

export function useSystems(spaceId: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: keys.systems(spaceId ?? ''),
    queryFn: () => call(api, 'systems.list', { spaceId: spaceId ?? '' }),
    enabled: spaceId !== null,
  });
}

export function useTickets(spaceId: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: keys.tickets(spaceId ?? ''),
    queryFn: () => call(api, 'tickets.list', { spaceId: spaceId ?? '' }),
    enabled: spaceId !== null,
  });
}

export function useTicketDetails(id: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: keys.ticket(id ?? ''),
    queryFn: () => call(api, 'tickets.get', { id: id ?? '' }),
    enabled: id !== null,
    // Drop targets depend on the latest state; the event listener refreshes it, but never serve one older than 5 s.
    staleTime: 5_000,
  });
}

export function useTicketEvents(id: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: keys.events(id ?? ''),
    queryFn: () => call(api, 'tickets.events', { id: id ?? '' }),
    enabled: id !== null,
  });
}

/** Details for the drag that just started: from the cache when fresh, otherwise one `tickets.get`. */
export const fetchDetails = (api: PpmApi, qc: QueryClient, id: string): Promise<TicketDetails> =>
  qc.fetchQuery({ queryKey: keys.ticket(id), queryFn: () => call(api, 'tickets.get', { id }), staleTime: 2_000 });

// --- cache patches --------------------------------------------------------------------------------------------

/** Every cached ticket list (one per space visited). */
const listQueries = (qc: QueryClient) => qc.getQueriesData<Ticket[]>({ queryKey: ['tickets'] });

export function findCachedTicket(qc: QueryClient, id: string): Ticket | undefined {
  for (const [, list] of listQueries(qc)) {
    const found = list?.find((t) => t.id === id);
    if (found) return found;
  }
  return undefined;
}

export function findCachedTicketByKey(qc: QueryClient, key: string): Ticket | undefined {
  for (const [, list] of listQueries(qc)) {
    const found = list?.find((t) => t.key === key);
    if (found) return found;
  }
  return undefined;
}

/** Put `ticket` into its space's list (replace by id, or add). The details entry keeps its own copy in step. */
export function patchTicket(qc: QueryClient, ticket: Ticket): void {
  qc.setQueryData<Ticket[]>(keys.tickets(ticket.spaceId), (list) => {
    if (!list) return list;
    const i = list.findIndex((t) => t.id === ticket.id);
    if (i === -1) return [...list, ticket];
    const next = [...list];
    next[i] = ticket;
    return next;
  });
  qc.setQueryData<TicketDetails>(keys.ticket(ticket.id), (d) =>
    d && d.ticket.version <= ticket.version ? { ...d, ticket } : d,
  );
}

/** Replace a cached ticket only if it is still exactly `expected` (an optimistic copy nobody has overwritten). */
export function restoreTicket(qc: QueryClient, expected: Ticket, original: Ticket): void {
  qc.setQueryData<Ticket[]>(keys.tickets(original.spaceId), (list) =>
    list?.map((t) => (t === expected ? original : t)),
  );
}

/** Read one ticket from the server and patch it in: the answer to a conflict, a refusal, or a change event. */
export async function refreshTicket(api: PpmApi, qc: QueryClient, id: string): Promise<TicketDetails | null> {
  const r = await api.invoke('tickets.get', { id });
  if (!r.ok) return null;
  qc.setQueryData(keys.ticket(id), r.value);
  patchTicket(qc, r.value.ticket);
  return r.value;
}

// --- writes in flight -------------------------------------------------------------------------------------------

/**
 * Tickets with a write in flight, and the newest version an event announced for each meanwhile. The echo of our own
 * write arrives before its answer (main pushes the event right after commit), so events for these tickets are held
 * until the answer lands instead of fetching a ticket the answer is about to carry.
 */
const inFlight = new WeakMap<QueryClient, Map<string, { count: number; seen: number }>>();

const flights = (qc: QueryClient) => {
  let map = inFlight.get(qc);
  if (!map) {
    map = new Map();
    inFlight.set(qc, map);
  }
  return map;
};

export function beginWrite(qc: QueryClient, id: string): void {
  const f = flights(qc).get(id);
  if (f) f.count++;
  else flights(qc).set(id, { count: 1, seen: -1 });
}

/** Call once the answer is patched in. Refetches if an event announced a newer version than the cache now has. */
export function endWrite(api: PpmApi, qc: QueryClient, id: string): void {
  const map = flights(qc);
  const f = map.get(id);
  if (!f) return;
  if (--f.count > 0) return;
  map.delete(id);
  const cached = findCachedTicket(qc, id);
  if (f.seen >= 0 && (cached === undefined || cached.version < f.seen)) void refreshTicket(api, qc, id);
}

/**
 * Listen to `tickets.changed` for as long as the app is mounted. Skips the fetch when every cached copy is already
 * at that version (e.g. the echo of our own write), and always refreshes the history of that ticket.
 */
export function useTicketSync(): void {
  const api = useApi();
  const qc = useQueryClient();
  useEffect(
    () =>
      api.on('tickets.changed', ({ ticketId, version }) => {
        void qc.invalidateQueries({ queryKey: keys.events(ticketId) });
        const flight = flights(qc).get(ticketId);
        if (flight) {
          flight.seen = Math.max(flight.seen, version);
          return;
        }
        const listed = findCachedTicket(qc, ticketId);
        const details = qc.getQueryData<TicketDetails>(keys.ticket(ticketId));
        // Same version but cached details: the PR or system around it may have changed (drop targets), so refetch.
        const behind = (listed === undefined || listed.version < version) && hasSpaceList(qc);
        if (behind || details !== undefined) void refreshTicket(api, qc, ticketId);
      }),
    [api, qc],
  );
}

const hasSpaceList = (qc: QueryClient) => listQueries(qc).some(([, list]) => list !== undefined);
