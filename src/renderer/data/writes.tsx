/**
 * Every ticket write the UI makes, in one place: the board, the backlog list, the drawer and New ticket all call
 * these, so optimistic moves, rollbacks and pending states behave the same everywhere.
 *
 * - A move the engine applies at once (`optimistic`) shows straight away; on any error the card goes back and the
 *   ticket is re-read, so it ends where the server says.
 * - A request that waits for something outside PPM (agent start, PR merge) never moves the card: the card shows a
 *   pending state ("Starting…", "Merging…") until the call answers.
 */
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { DropPosition, MergeMethod, PpmApi, Request, Ticket, TicketEvent, TicketPatch } from '../../shared/api';
import type { PpmError } from '../../shared/result';
import type { ActionId, Requirement } from '../../shared/workflow/actions';
import { hasManualOrder, rankBetween, sortColumn } from '../../shared/workflow/rank';
import type { Status } from '../../shared/workflow/statuses';
import { useApi } from '../app/preferences';
import { beginWrite, endWrite, findCachedTicket, keys, patchTicket, refreshTicket, restoreTicket } from './queries';

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: PpmError };

/** What a card is waiting for. */
export type Pending = 'starting' | 'merging';

// --- pending states -------------------------------------------------------------------------------------------

type PendingStore = {
  get(): ReadonlyMap<string, Pending>;
  set(id: string, pending: Pending | null): void;
  subscribe(listener: () => void): () => void;
};

function createPendingStore(): PendingStore {
  let state: ReadonlyMap<string, Pending> = new Map();
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(id, pending) {
      const next = new Map(state);
      if (pending) next.set(id, pending);
      else next.delete(id);
      state = next;
      for (const l of listeners) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const PendingContext = createContext<PendingStore | null>(null);

export function PendingProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createPendingStore);
  return <PendingContext.Provider value={store}>{children}</PendingContext.Provider>;
}

const usePendingStore = (): PendingStore => {
  const store = useContext(PendingContext);
  if (!store) throw new Error('usePending outside PendingProvider');
  return store;
};

/** Every card that waits for an outside answer. */
export function usePendingMap(): ReadonlyMap<string, Pending> {
  const store = usePendingStore();
  return useSyncExternalStore(store.subscribe, store.get);
}

// --- optimistic placement -------------------------------------------------------------------------------------

const safeRank = (prev: string | null, next: string | null): string | null => {
  try {
    return rankBetween(prev, next);
  } catch {
    return null;
  }
};

/** Where the card shows while the server decides: the dropped position in Backlog/Ready, else by last change. */
function optimisticMove(qc: QueryClient, ticket: Ticket, to: Status, position: DropPosition | null): Ticket {
  const list = qc.getQueryData<Ticket[]>(keys.tickets(ticket.spaceId)) ?? [];
  let rank: string | null = null;
  if (hasManualOrder(to)) {
    const rankOf = (id: string | null) => (id === null ? null : (list.find((t) => t.id === id)?.rank ?? null));
    if (position) rank = safeRank(rankOf(position.prevId), rankOf(position.nextId));
    else {
      const column = sortColumn(
        to,
        list.filter((t) => t.status === to && t.id !== ticket.id),
      );
      rank = safeRank(column.at(-1)?.rank ?? null, null);
    }
  }
  return { ...ticket, status: to, rank, updatedAt: new Date().toISOString() };
}

// --- writes ---------------------------------------------------------------------------------------------------

export interface TransitionArgs {
  ticket: Ticket;
  action: ActionId;
  to: Status;
  /** The version the user saw when they started (drag start): a newer one on the server answers CONFLICT. */
  expectedVersion: number;
  input?: Partial<Record<Requirement, string>>;
  position?: DropPosition | null;
  /** Show the move before the server answers. False for moves confirmed outside PPM. */
  optimistic: boolean;
}

export function useTicketWrites() {
  const api = useApi();
  const qc = useQueryClient();
  const pending = usePendingStore();
  // Writes stay valid when the component that started them unmounts (the drawer closes mid-merge).
  const ref = useRef({ api, qc });
  ref.current = { api, qc };

  const run = useCallback(
    async <T,>(
      ticket: Ticket | null,
      optimistic: Ticket | null,
      send: (api: PpmApi) => Promise<{ ok: true; value: T } | { ok: false; error: PpmError }>,
      landed: (value: T) => Ticket | null,
    ): Promise<Outcome<T>> => {
      const { api, qc } = ref.current;
      if (ticket) beginWrite(qc, ticket.id);
      try {
        if (ticket && optimistic) patchTicket(qc, optimistic);
        const r = await send(api);
        if (r.ok) {
          const t = landed(r.value);
          if (t) patchTicket(qc, t);
          if (ticket) {
            // The new status brings new actions and drop targets; the history has a new line.
            void qc.invalidateQueries({ queryKey: keys.ticket(ticket.id) });
            void qc.invalidateQueries({ queryKey: keys.events(ticket.id) });
          }
          return r;
        }
        if (ticket) {
          if (optimistic) restoreTicket(qc, optimistic, ticket);
          // The server's state wins: after a conflict this is where the card really is now.
          await refreshTicket(api, qc, ticket.id);
        }
        return r;
      } finally {
        if (ticket) endWrite(api, qc, ticket.id);
      }
    },
    [],
  );

  const transition = useCallback(
    (a: TransitionArgs): Promise<Outcome<{ ticket: Ticket; event: TicketEvent | null }>> => {
      const { qc } = ref.current;
      const shown = findCachedTicket(qc, a.ticket.id) ?? a.ticket;
      const optimistic = a.optimistic ? optimisticMove(qc, shown, a.to, a.position ?? null) : null;
      return run(
        shown,
        optimistic,
        (api) =>
          api.invoke('tickets.transition', {
            id: a.ticket.id,
            action: a.action,
            input: a.input ?? {},
            expectedVersion: a.expectedVersion,
            position: a.position ?? null,
          }),
        (v) => v.ticket,
      );
    },
    [run],
  );

  const reorder = useCallback(
    (a: { ticket: Ticket; expectedVersion: number; prevId: string | null; nextId: string | null }) => {
      const { qc } = ref.current;
      const shown = findCachedTicket(qc, a.ticket.id) ?? a.ticket;
      const optimistic = optimisticMove(qc, shown, shown.status, { prevId: a.prevId, nextId: a.nextId });
      return run(
        shown,
        optimistic,
        (api) =>
          api.invoke('tickets.reorder', {
            id: a.ticket.id,
            expectedVersion: a.expectedVersion,
            prevId: a.prevId,
            nextId: a.nextId,
          }),
        (t) => t,
      );
    },
    [run],
  );

  /** Waits outside PPM: the card stays put and shows `kind` until the call answers. */
  const external = useCallback(
    async (ticket: Ticket, kind: Pending, send: (api: PpmApi) => ReturnType<PpmApi['invoke']>) => {
      pending.set(ticket.id, kind);
      try {
        return (await run(ticket, null, send as never, (t: Ticket) => t)) as Outcome<Ticket>;
      } finally {
        pending.set(ticket.id, null);
      }
    },
    [pending, run],
  );

  const requestAgentStart = useCallback(
    (a: { ticket: Ticket; expectedVersion: number }) =>
      external(a.ticket, 'starting', (api) =>
        api.invoke('tickets.requestAgentStart', { id: a.ticket.id, expectedVersion: a.expectedVersion }),
      ),
    [external],
  );

  const mergePr = useCallback(
    (a: { ticket: Ticket; expectedVersion: number; method: MergeMethod; sha: string; markReady: boolean }) =>
      external(a.ticket, 'merging', (api) =>
        api.invoke('tickets.mergePr', {
          id: a.ticket.id,
          expectedVersion: a.expectedVersion,
          method: a.method,
          sha: a.sha,
          markReady: a.markReady,
        }),
      ),
    [external],
  );

  const update = useCallback(
    (a: { ticket: Ticket; patch: TicketPatch }) =>
      run(
        a.ticket,
        null,
        (api) => api.invoke('tickets.update', { id: a.ticket.id, expectedVersion: a.ticket.version, patch: a.patch }),
        (t) => t,
      ),
    [run],
  );

  const create = useCallback(
    (input: Request<'tickets.create'>) =>
      run(
        null,
        null,
        (api) => api.invoke('tickets.create', input),
        (t) => t,
      ),
    [run],
  );

  return useMemo(
    () => ({ transition, reorder, requestAgentStart, mergePr, update, create }),
    [transition, reorder, requestAgentStart, mergePr, update, create],
  );
}

export type TicketWrites = ReturnType<typeof useTicketWrites>;
