/**
 * Spaces and tickets for the browser mock. The rules are not repeated here: every move goes through the same
 * src/shared/workflow engine as main (machine.apply, ticketMoves, rank), so the mock refuses exactly what Electron
 * refuses. Only the storage differs (Maps instead of SQLite).
 */
import type {
  EventName,
  EventPayload,
  PpmHandlers,
  PrSummary,
  Space,
  System,
  Ticket,
  TicketEvent,
} from '../../shared/api';
import { PpmFailure } from '../../shared/result';
import { type ActionId, getAction } from '../../shared/workflow/actions';
import { ticketMoves } from '../../shared/workflow/board';
import type { SystemHealth, WorkflowContext } from '../../shared/workflow/guards';
import { countByNode } from '../../shared/workflow/layout';
import { type Actor, apply, check, localHuman } from '../../shared/workflow/machine';
import { hasManualOrder, RankError, rankBetween, rankOnEntry, sortColumn } from '../../shared/workflow/rank';
import { COLUMN_ORDER, canEditRoute, type PrState, type Status } from '../../shared/workflow/statuses';
import { MOCK_REPOS, mockSystem } from './mock-systems';

type TicketChannels =
  | 'spaces.list'
  | 'spaces.create'
  | 'tickets.list'
  | 'tickets.counts'
  | 'tickets.get'
  | 'tickets.create'
  | 'tickets.update'
  | 'tickets.transition'
  | 'tickets.reorder'
  | 'tickets.events';

/** A mock system is the contract's System; mock-systems.ts adds, clones and checks them. */
export type MockSystem = System;

export interface MockTicketsOptions {
  emit: <E extends EventName>(event: E, payload: EventPayload<E>) => void;
  now?: () => Date;
  /** Whether the ticket's run is going (mock-agents.ts), for the workflow guard. */
  agentAtWork?: (ticketId: string) => boolean;
  /** After every committed ticket change, with the workflow action (or `edited`, `created`). */
  onMoved?: (ticket: Ticket, action: string) => void;
  /** Seed the Travelmc space with systems and tickets in several columns. Default true. */
  seed?: boolean;
}

export const MOCK_SPACE_ID = 'space-trv';
/** The seeded ticket in In review, with PR #12. */
export const MOCK_REVIEW_KEY = 'TRV-6';

/** What the mock agent (mock-agents.ts) needs from the tickets. */
export interface MockTicketsBridge {
  load(id: string): Ticket;
  all(): Ticket[];
  /** Same checks as main for something outside PPM confirms: CONFLICT or REFUSED. */
  check(id: string, expectedVersion: number, action: 'agent_starts' | 'merge_pr'): Ticket;
  /** Move a ticket as the agent, GitHub or the local human. False when the workflow refuses. */
  move(id: string, action: ActionId, actor: Actor, note: Record<string, unknown>): boolean;
  pr(id: string): PrSummary | null;
  /** Merge `patch` into the ticket's PR, creating it when there is none. */
  putPr(id: string, patch: Partial<PrSummary>): PrSummary;
}

export function createMockTickets(options: MockTicketsOptions): Pick<PpmHandlers, TicketChannels> & {
  /** Tests and design tools: set or clear a ticket's PR, as if it had changed on GitHub. */
  setPr(ticketId: string, state: PrState | null, patch?: Partial<PrSummary>): void;
  bridge: MockTicketsBridge;
  systems: Map<string, MockSystem>;
  spaceExists(id: string): boolean;
  /** How many tickets point at the system (a system in use can't be removed). */
  ticketsUsing(systemId: string): number;
} {
  const now = () => (options.now ?? (() => new Date()))().toISOString();
  const actor: Actor = localHuman();
  let nextId = 1;
  const newId = (prefix: string) => `${prefix}-${nextId++}`;

  const spaces = new Map<string, Space & { nextNumber: number }>();
  const systems = new Map<string, MockSystem>();
  const tickets = new Map<string, Ticket>();
  const history = new Map<string, TicketEvent[]>();
  const prs = new Map<string, PrState>();
  /** What the review panel shows; `state` is kept equal to `prs`. */
  const prSummaries = new Map<string, PrSummary>();
  let nextEventId = 1;

  const load = (id: string): Ticket => {
    const t = tickets.get(id);
    if (!t) throw new PpmFailure('NOT_FOUND', `no ticket ${id}`);
    return t;
  };
  const spaceOf = (id: string) => {
    const s = spaces.get(id);
    if (!s) throw new PpmFailure('NOT_FOUND', `no space ${id}`);
    return s;
  };
  const contextFor = (t: Ticket): WorkflowContext => {
    const system = t.systemId ? systems.get(t.systemId) : undefined;
    const pr = prs.get(t.id);
    const h = system?.health;
    const health: SystemHealth | null = h
      ? h.reason
        ? { ready: h.ready, reason: h.reason }
        : { ready: h.ready }
      : null;
    return {
      system: system ? { id: system.id, health } : null,
      pr: pr ? { state: pr } : null,
      agentAtWork: options.agentAtWork?.(t.id) ?? false,
    };
  };
  const prSummaryFor = (t: Ticket): PrSummary | null => {
    const state = prs.get(t.id);
    if (!state) return null;
    const known = prSummaries.get(t.id);
    if (known) return { ...known, state, ...(state === 'open' ? {} : { canMerge: false, reasons: ['CLOSED'] }) };
    return {
      number: t.number + 100,
      title: t.title,
      url: `https://github.com/pvs/${t.systemId ?? 'repo'}/pull/${t.number + 100}`,
      state,
      draft: false,
      baseBranch: 'main',
      headBranch: `ppm/${t.key.toLowerCase()}`,
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      checks: { passed: 0, failed: 0, pending: 0 },
      headSha: `${t.id}-head`,
      canMerge: state === 'open',
      reasons: state === 'open' ? [] : ['CLOSED'],
      updatedBy: null,
      mergeMethod: 'squash',
    };
  };
  const conflict = (current: Ticket) =>
    new PpmFailure('CONFLICT', `ticket ${current.key} was changed by someone else (now version ${current.version})`, {
      ticket: current,
    });
  const checkVersion = (t: Ticket, expected: number) => {
    if (t.version !== expected) throw conflict(t);
  };
  const save = (t: Ticket, action: string): Ticket => {
    tickets.set(t.id, t);
    options.emit('tickets.changed', { ticketId: t.id, version: t.version });
    options.onMoved?.(t, action);
    return t;
  };
  const log = (e: Omit<TicketEvent, 'id'>): TicketEvent => {
    const event = { ...e, id: nextEventId++ };
    history.set(e.ticketId, [...(history.get(e.ticketId) ?? []), event]);
    return event;
  };
  const lastRank = (spaceId: string, status: Status): string | null => {
    let max: string | null = null;
    for (const t of tickets.values()) {
      if (t.spaceId === spaceId && t.status === status && t.rank !== null && (max === null || t.rank > max))
        max = t.rank;
    }
    return max;
  };
  const neighbourRank = (t: Ticket, status: Status, id: string | null): string | null => {
    if (id === null) return null;
    const n = tickets.get(id);
    if (!n || n.id === t.id || n.spaceId !== t.spaceId || n.status !== status || n.rank === null) throw conflict(t);
    return n.rank;
  };

  const createSpace = (key: string, name: string, id = newId('space')): Space => {
    if ([...spaces.values()].some((s) => s.key === key)) {
      throw new PpmFailure('VALIDATION', `a space with key ${key} already exists`);
    }
    const space = { id, key, name, createdAt: now(), nextNumber: 1 };
    spaces.set(id, space);
    return { id, key, name, createdAt: space.createdAt };
  };

  const handlers: Pick<PpmHandlers, TicketChannels> = {
    'spaces.list': () =>
      [...spaces.values()].map(({ nextNumber: _n, ...s }) => s).sort((a, b) => a.name.localeCompare(b.name)),
    'spaces.create': ({ key, name }) => createSpace(key, name),
    'tickets.list': ({ spaceId }) => {
      spaceOf(spaceId);
      const mine = [...tickets.values()].filter((t) => t.spaceId === spaceId);
      return COLUMN_ORDER.flatMap((status) =>
        sortColumn(
          status,
          mine.filter((t) => t.status === status),
        ),
      );
    },
    'tickets.counts': ({ spaceId }) => {
      spaceOf(spaceId);
      const mine = [...tickets.values()].filter((t) => t.spaceId === spaceId);
      return countByNode(mine.map((t) => ({ status: t.status, route: t.route, count: 1 })));
    },
    'tickets.get': ({ id }) => {
      const t = load(id);
      return { ticket: t, pr: prSummaryFor(t), ...ticketMoves(t, actor, contextFor(t)) };
    },
    'tickets.events': ({ id }) => {
      load(id);
      return history.get(id) ?? [];
    },

    'tickets.create': (input) => {
      const space = spaceOf(input.spaceId);
      if (input.systemId !== null && systems.get(input.systemId)?.spaceId !== space.id) {
        throw new PpmFailure('NOT_FOUND', `no system ${input.systemId} in space ${space.key}`);
      }
      const number = space.nextNumber++;
      const at = now();
      const t: Ticket = {
        id: newId('ticket'),
        spaceId: space.id,
        key: `${space.key}-${number}`,
        number,
        title: input.title.trim(),
        descriptionMd: input.descriptionMd,
        type: input.type,
        status: 'submitted',
        route: input.route,
        systemId: input.systemId,
        requester: actor.id,
        owner: input.owner,
        rank: null,
        agentAskQuestions: input.agentAskQuestions,
        agentPrMode: input.agentPrMode,
        version: 0,
        createdAt: at,
        updatedAt: at,
      };
      log({
        ticketId: t.id,
        at,
        actorKind: actor.kind,
        actor: actor.id,
        role: 'R',
        action: 'created',
        from: null,
        to: 'submitted',
        payload: {},
      });
      return save(t, 'created');
    },

    'tickets.update': ({ id, expectedVersion, patch }) => {
      const current = load(id);
      checkVersion(current, expectedVersion);
      const fields = Object.entries(patch).filter(([k, v]) => v !== undefined && v !== current[k as keyof Ticket]) as [
        keyof typeof patch,
        unknown,
      ][];
      if (fields.length === 0) return current;
      if (patch.route !== undefined && patch.route !== current.route && !canEditRoute(current.status)) {
        throw new PpmFailure('REFUSED', `the route cannot change once the ticket is ${current.status}`, {
          code: 'ROUTE_LOCKED',
          reason: null,
          message: `route is locked in ${current.status}`,
        });
      }
      if (patch.systemId && systems.get(patch.systemId)?.spaceId !== current.spaceId) {
        throw new PpmFailure('NOT_FOUND', `no system ${patch.systemId} in this space`);
      }
      const at = now();
      const next: Ticket = {
        ...current,
        ...Object.fromEntries(fields),
        ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
        version: current.version + 1,
        updatedAt: at,
      };
      const names = fields.map(([k]) => k);
      log({
        ticketId: id,
        at,
        actorKind: actor.kind,
        actor: actor.id,
        role: null,
        action: 'edited',
        from: current.status,
        to: current.status,
        payload:
          patch.route && patch.route !== current.route
            ? { fields: names, route: { from: current.route, to: patch.route } }
            : { fields: names },
      });
      return save(next, 'edited');
    },

    'tickets.transition': ({ id, action, input, expectedVersion, position }) => {
      const current = load(id);
      checkVersion(current, expectedVersion);
      const at = now();
      const applied = apply(current, action, input, actor, contextFor(current), at);
      if (!applied.ok) throw new PpmFailure('REFUSED', applied.refusal.message, { ...applied.refusal });
      if (applied.event === null) return { ticket: current, event: null };
      const to = applied.next.status;
      let rank: string | null = null;
      if (hasManualOrder(to)) {
        try {
          const at = position
            ? {
                prev: neighbourRank(current, to, position.prevId),
                next: neighbourRank(current, to, position.nextId),
              }
            : null;
          rank = rankOnEntry(lastRank(current.spaceId, to), at);
        } catch (e) {
          if (e instanceof RankError) throw conflict(current);
          throw e;
        }
      }
      const ticket = { ...current, status: to, rank, version: current.version + 1, updatedAt: at };
      const event = log({ ticketId: id, ...applied.event });
      save(ticket, action);
      return { ticket, event };
    },

    'tickets.reorder': ({ id, expectedVersion, prevId, nextId }) => {
      const current = load(id);
      checkVersion(current, expectedVersion);
      if (!hasManualOrder(current.status)) {
        throw new PpmFailure('REFUSED', `${current.status} has no manual order`, {
          code: 'NO_MANUAL_ORDER',
          reason: null,
          message: `${current.status} sorts by last change`,
        });
      }
      let rank: string;
      try {
        rank = rankBetween(
          neighbourRank(current, current.status, prevId),
          neighbourRank(current, current.status, nextId),
        );
      } catch (e) {
        if (e instanceof RankError) throw conflict(current);
        throw e;
      }
      return save({ ...current, rank, version: current.version + 1, updatedAt: now() }, 'reordered');
    },
  };

  const bridge: MockTicketsBridge = {
    load,
    all: () => [...tickets.values()],
    check(id, expectedVersion, action) {
      const current = load(id);
      checkVersion(current, expectedVersion);
      const checked = check(current, getAction(action), actor, contextFor(current), { asRequest: true });
      if (!checked.ok) throw new PpmFailure('REFUSED', checked.refusal.message, { ...checked.refusal });
      return current;
    },
    move(id, action, by, note) {
      const current = load(id);
      const at = now();
      const applied = apply(current, action, {}, by, contextFor(current), at);
      if (!applied.ok || applied.event === null) return false;
      const to = applied.next.status;
      const rank = hasManualOrder(to) ? rankOnEntry(lastRank(current.spaceId, to), null) : null;
      log({ ticketId: id, ...applied.event, payload: { ...note, ...applied.event.payload } });
      save({ ...current, status: to, rank, version: current.version + 1, updatedAt: at }, action);
      return true;
    },
    pr: (id) => prSummaryFor(load(id)),
    putPr(id, patch) {
      const t = load(id);
      if (!prs.has(id)) prs.set(id, 'open');
      const next = { ...(prSummaryFor(t) as PrSummary), ...patch };
      prs.set(id, next.state);
      prSummaries.set(id, next);
      return next;
    },
  };

  if (options.seed !== false) seedTravelmc();

  return {
    ...handlers,
    systems,
    spaceExists: (id) => spaces.has(id),
    ticketsUsing: (systemId) => [...tickets.values()].filter((t) => t.systemId === systemId).length,
    bridge,
    setPr(ticketId, state, patch) {
      const t = load(ticketId);
      if (state) bridge.putPr(ticketId, { ...patch, state });
      else prs.delete(ticketId);
      options.emit('tickets.changed', { ticketId, version: t.version });
    },
  };

  /**
   * Two worca-ready systems and one that is cloned but not registered in worca, and cards in several columns, so
   * both guard paths show.
   */
  function seedTravelmc(): void {
    createSpace('TRV', 'Travelmc', MOCK_SPACE_ID);
    const sys = (name: string, worca = true) => {
      const s = mockSystem({
        id: `system-${name}`,
        spaceId: MOCK_SPACE_ID,
        name,
        repo: MOCK_REPOS.find((r) => r.name === name),
        cloned: true,
        worca,
      });
      systems.set(s.id, s);
      return s.id;
    };
    const web = sys('travelmc-web');
    const api = sys('travelmc-api');
    const admin = sys('legacy-admin', false);

    const seed = (
      title: string,
      type: Ticket['type'],
      route: Ticket['route'],
      systemId: string | null,
      moves: { action: Parameters<typeof apply>[1]; input?: Record<string, string>; by?: Actor }[],
      pr?: PrState,
      summary?: Omit<PrSummary, 'state' | 'title'>,
    ) => {
      const t = handlers['tickets.create']({
        spaceId: MOCK_SPACE_ID,
        title,
        descriptionMd: '',
        type,
        route,
        systemId,
        owner: null,
        agentAskQuestions: true,
        agentPrMode: 'ready',
      }) as Ticket;
      let current = t;
      for (const m of moves) {
        if (m.by) {
          // Agent moves do not come through IPC; apply them with the agent as actor.
          const r = apply(current, m.action, {}, m.by, contextFor(current), now());
          if (!r.ok || r.event === null) throw new Error(`mock seed: ${m.action} refused on ${title}`);
          current = { ...current, status: r.next.status, rank: null, version: current.version + 1, updatedAt: now() };
          tickets.set(current.id, current);
          log({ ticketId: current.id, ...r.event });
          continue;
        }
        const r = handlers['tickets.transition']({
          id: current.id,
          action: m.action as never,
          input: m.input ?? {},
          expectedVersion: current.version,
          position: null,
        }) as { ticket: Ticket };
        current = r.ticket;
      }
      if (pr) prs.set(current.id, pr);
      if (summary) prSummaries.set(current.id, { ...summary, title, state: pr ?? 'open' });
      return current;
    };
    const worca: Actor = { kind: 'agent', id: 'worca' };

    seed('Search results flicker on scroll', 'bug', 'agent', web, []);
    seed('Export bookings as CSV', 'feature', 'person', null, [{ action: 'approve' }]);
    seed('Upgrade the payment SDK', 'chore', 'agent', admin, [{ action: 'approve' }]);
    seed('Hotel cards: show the cancellation policy', 'improvement', 'agent', web, [
      { action: 'approve' },
      { action: 'mark_ready' },
    ]);
    seed('Translate checkout to Bulgarian', 'feature', 'person', null, [
      { action: 'approve' },
      { action: 'mark_ready' },
      { action: 'start_work' },
    ]);
    seed(
      'Fix the timezone in itinerary emails',
      'bug',
      'agent',
      api,
      [
        { action: 'approve' },
        { action: 'mark_ready' },
        { action: 'agent_starts', by: worca },
        { action: 'pr_opened', by: worca },
      ],
      'open',
      {
        number: 12,
        url: 'https://github.com/pvs/travelmc-api/pull/12',
        draft: false,
        baseBranch: 'main',
        headBranch: 'ppm/trv-6-itinerary-timezone',
        headSha: 'seed-head',
        additions: 48,
        deletions: 11,
        changedFiles: 3,
        checks: { passed: 4, failed: 0, pending: 1 },
        canMerge: false,
        reasons: ['CHECKS_PENDING'],
        updatedBy: { attempt: 1, kind: 'new' },
        mergeMethod: 'squash',
      },
    );
  }
}
