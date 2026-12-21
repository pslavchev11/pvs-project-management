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
import { isHealthCode } from '../../shared/systems';
import { getAction } from '../../shared/workflow/actions';
import { ticketMoves } from '../../shared/workflow/board';
import type { SystemHealth, WorkflowContext } from '../../shared/workflow/guards';
import { type Actor, apply, check, localHuman } from '../../shared/workflow/machine';
import { hasManualOrder, RankError, rankBetween, rankOnEntry, sortColumn } from '../../shared/workflow/rank';
import { COLUMN_ORDER, canEditRoute, type PrState, type Status } from '../../shared/workflow/statuses';

type TicketChannels =
  | 'spaces.list'
  | 'spaces.create'
  | 'systems.list'
  | 'tickets.list'
  | 'tickets.get'
  | 'tickets.create'
  | 'tickets.update'
  | 'tickets.transition'
  | 'tickets.reorder'
  | 'tickets.requestAgentStart'
  | 'tickets.mergePr'
  | 'tickets.events';

export interface MockSystem {
  id: string;
  spaceId: string;
  name: string;
  /** null: not configured yet. */
  health: SystemHealth | null;
}

export interface MockTicketsOptions {
  emit: <E extends EventName>(event: E, payload: EventPayload<E>) => void;
  now?: () => Date;
  /** Seed the Travelmc space with systems and tickets in several columns. Default true. */
  seed?: boolean;
}

export const MOCK_SPACE_ID = 'space-trv';

export function createMockTickets(options: MockTicketsOptions): Pick<PpmHandlers, TicketChannels> & {
  /** Tests and design tools: set or clear a ticket's PR state (plan 7 fills it in for real). */
  setPr(ticketId: string, state: PrState | null): void;
  systems: Map<string, MockSystem>;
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
    return { system: system ? { id: system.id, health: system.health } : null, pr: pr ? { state: pr } : null };
  };
  const prSummaryFor = (t: Ticket): PrSummary | null => {
    const state = prs.get(t.id);
    if (!state) return null;
    const known = prSummaries.get(t.id);
    if (known) return { ...known, state };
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
      canMerge: state === 'open',
      blockers: [],
      mergeMethod: 'squash',
    };
  };
  /** Same as main until plan 7: check the version and the workflow, then say the bridge is missing. */
  const requestExternal = (id: string, expectedVersion: number, action: 'agent_starts' | 'merge_pr'): Ticket => {
    const current = load(id);
    checkVersion(current, expectedVersion);
    const checked = check(current, getAction(action), actor, contextFor(current), { asRequest: true });
    if (!checked.ok) throw new PpmFailure('REFUSED', checked.refusal.message, { ...checked.refusal });
    throw new PpmFailure('AGENT_NOT_CONFIGURED', 'the agent bridge is not set up yet (PLAN-worca-bridge)');
  };
  const conflict = (current: Ticket) =>
    new PpmFailure('CONFLICT', `ticket ${current.key} was changed by someone else (now version ${current.version})`, {
      ticket: current,
    });
  const checkVersion = (t: Ticket, expected: number) => {
    if (t.version !== expected) throw conflict(t);
  };
  const save = (t: Ticket): Ticket => {
    tickets.set(t.id, t);
    options.emit('tickets.changed', { ticketId: t.id, version: t.version });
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
    'systems.list': ({ spaceId }) => {
      spaceOf(spaceId);
      return [...systems.values()]
        .filter((s) => s.spaceId === spaceId)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(
          (s): System => ({
            id: s.id,
            spaceId: s.spaceId,
            name: s.name,
            githubRepoId: null,
            fullName: null,
            htmlUrl: null,
            private: null,
            forkOf: null,
            localPath: null,
            clonedByPpm: false,
            clone: { state: 'none', error: null, progress: null },
            worcaProjectName: null,
            health: s.health
              ? {
                  ready: s.health.ready,
                  reason: isHealthCode(s.health.reason) ? s.health.reason : null,
                  reasons: isHealthCode(s.health.reason) ? [s.health.reason] : [],
                  checkedAt: new Date(0).toISOString(),
                }
              : null,
          }),
        );
    },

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
      return save(t);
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
      return save(next);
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
      save(ticket);
      return { ticket, event };
    },

    'tickets.requestAgentStart': ({ id, expectedVersion }) => requestExternal(id, expectedVersion, 'agent_starts'),
    'tickets.mergePr': ({ id, expectedVersion }) => requestExternal(id, expectedVersion, 'merge_pr'),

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
      return save({ ...current, rank, version: current.version + 1, updatedAt: now() });
    },
  };

  if (options.seed !== false) seedTravelmc();

  return {
    ...handlers,
    systems,
    setPr(ticketId, state) {
      const t = load(ticketId);
      if (state) prs.set(ticketId, state);
      else prs.delete(ticketId);
      options.emit('tickets.changed', { ticketId, version: t.version });
    },
  };

  /** Two worca-ready systems and one that is not, and cards in several columns, so both guard paths show. */
  function seedTravelmc(): void {
    createSpace('TRV', 'Travelmc', MOCK_SPACE_ID);
    const sys = (name: string, health: SystemHealth | null) => {
      const s = { id: `system-${name}`, spaceId: MOCK_SPACE_ID, name, health };
      systems.set(s.id, s);
      return s.id;
    };
    const web = sys('travelmc-web', { ready: true });
    const api = sys('travelmc-api', { ready: true });
    const admin = sys('legacy-admin', { ready: false, reason: 'NOT_IN_WORCA' });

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
          // Agent moves (plan 7) do not come through IPC; apply them with the agent as actor.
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
        additions: 48,
        deletions: 11,
        changedFiles: 3,
        checks: { passed: 4, failed: 0, pending: 1 },
        canMerge: false,
        blockers: ['1 check is still running'],
        mergeMethod: 'squash',
      },
    );
  }
}
