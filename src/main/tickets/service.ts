/**
 * Every ticket change goes through here: create, update, transition and reorder, each in one transaction. The rules
 * come from src/shared/workflow; this file adds the database, the optimistic `version` check, the event log and the
 * `tickets.changed` push. The board (plan 5) and the agent bridge (plan 7) both call it, so they cannot drift apart.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  DropPosition,
  MergeMethod,
  PrSummary,
  Space,
  System,
  Ticket,
  TicketCreate,
  TicketDetails,
  TicketEvent,
  TicketPatch,
} from '../../shared/api';
import { PpmFailure } from '../../shared/result';
import { getAction } from '../../shared/workflow/actions';
import { ticketMoves } from '../../shared/workflow/board';
import type { WorkflowContext } from '../../shared/workflow/guards';
import { type ActionInput, type Actor, apply, check, type WorkflowEvent } from '../../shared/workflow/machine';
import { hasManualOrder, RankError, type RankPosition, rankBetween, rankOnEntry } from '../../shared/workflow/rank';
import { canEditRoute, type Status } from '../../shared/workflow/statuses';
import { inTransaction } from '../db/tx';
import {
  createTicketsRepo,
  type SpaceRow,
  type SystemRow,
  type TicketEventRow,
  type TicketUpdate,
  type TicketWithKeyRow,
} from './repo';

export interface TicketServiceDeps {
  db: DatabaseSync;
  now?: () => Date;
  newId?: () => string;
  /** Called after each commit that changed a ticket; main pushes `tickets.changed` from here. */
  onChanged?: (change: { ticketId: string; version: number }) => void;
  /**
   * What the engine knows about the ticket's surroundings. The default reads the system row (no health yet, so the
   * agent route is NOT_CONFIGURED until PLAN-github-systems) and knows no PR (until plan 7).
   */
  context?: (ticket: Ticket, system: SystemRow | null) => WorkflowContext;
  /** The ticket's PR for the review panel. Plan 7 supplies it; until then no ticket has one. */
  prSummary?: (ticket: Ticket) => PrSummary | null;
}

export interface TransitionRequest {
  id: string;
  action: string;
  input?: ActionInput;
  /** Leave out only for callers that act on the latest state by design (e.g. GitHub sync noticing a merge). */
  expectedVersion?: number;
  /** Where to place the card when it enters Backlog or Ready; bottom when absent. */
  position?: DropPosition | null;
}

export interface ReorderRequest {
  id: string;
  expectedVersion: number;
  prevId: string | null;
  nextId: string | null;
}

const defaultContext = (_ticket: Ticket, system: SystemRow | null): WorkflowContext => ({
  system: system ? { id: system.id } : null,
  pr: null,
});

export const toTicket = (row: TicketWithKeyRow): Ticket => ({
  id: row.id,
  spaceId: row.space_id,
  key: `${row.space_key}-${row.number}`,
  number: row.number,
  title: row.title,
  descriptionMd: row.description_md,
  type: row.type as Ticket['type'],
  status: row.status as Ticket['status'],
  route: row.route as Ticket['route'],
  systemId: row.system_id,
  requester: row.requester,
  owner: row.owner,
  rank: row.rank,
  agentAskQuestions: row.agent_ask_questions === 1,
  agentPrMode: row.agent_pr_mode as Ticket['agentPrMode'],
  version: row.version,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** No health column yet (PLAN-github-systems adds it), so every system reads as not configured. */
const toSystem = (row: SystemRow): System => ({ id: row.id, spaceId: row.space_id, name: row.name, health: null });

const toSpace = (row: SpaceRow): Space => ({ id: row.id, key: row.key, name: row.name, createdAt: row.created_at });

const toEvent = (row: TicketEventRow): TicketEvent => ({
  id: row.id,
  ticketId: row.ticket_id,
  at: row.at,
  actorKind: row.actor_kind as TicketEvent['actorKind'],
  actor: row.actor,
  role: row.role as TicketEvent['role'],
  action: row.action,
  from: row.from_status as TicketEvent['from'],
  to: row.to_status as TicketEvent['to'],
  payload: JSON.parse(row.payload_json) as TicketEvent['payload'],
});

/** Columns of the patch, as stored. */
const PATCH_COLUMNS = {
  title: 'title',
  descriptionMd: 'description_md',
  type: 'type',
  route: 'route',
  systemId: 'system_id',
  owner: 'owner',
  agentAskQuestions: 'agent_ask_questions',
  agentPrMode: 'agent_pr_mode',
} as const satisfies Record<keyof TicketPatch, keyof TicketUpdate>;

export type TicketService = ReturnType<typeof createTicketService>;

export function createTicketService(deps: TicketServiceDeps) {
  const { db } = deps;
  const repo = createTicketsRepo(db);
  const now = () => (deps.now ?? (() => new Date()))().toISOString();
  const newId = deps.newId ?? randomUUID;
  const contextOf = deps.context ?? defaultContext;

  const load = (id: string): Ticket => {
    const row = repo.getTicket(id);
    if (!row) throw new PpmFailure('NOT_FOUND', `no ticket ${id}`);
    return toTicket(row);
  };

  const contextFor = (ticket: Ticket): WorkflowContext =>
    contextOf(ticket, ticket.systemId ? (repo.getSystem(ticket.systemId) ?? null) : null);

  const conflict = (current: Ticket): PpmFailure =>
    new PpmFailure('CONFLICT', `ticket ${current.key} was changed by someone else (now version ${current.version})`, {
      ticket: current,
    });

  const checkVersion = (ticket: Ticket, expected: number | undefined) => {
    if (expected !== undefined && ticket.version !== expected) throw conflict(ticket);
  };

  /** The UPDATE … WHERE version = ?; zero rows means someone else won. */
  const write = (ticket: Ticket, fields: TicketUpdate, at: string): Ticket => {
    if (!repo.updateTicket(ticket.id, ticket.version, fields, at)) throw conflict(load(ticket.id));
    return load(ticket.id);
  };

  const logEvent = (
    ticketId: string,
    e: Omit<WorkflowEvent, 'action' | 'from' | 'payload'> & { action: string; from: Status | null; payload: object },
  ) =>
    repo.insertEvent({
      ticket_id: ticketId,
      at: e.at,
      actor_kind: e.actorKind,
      actor: e.actor,
      role: e.role,
      action: e.action,
      from_status: e.from,
      to_status: e.to,
      payload_json: JSON.stringify(e.payload),
    });

  /** The rank of a neighbour named in a drop, which must be a ranked card in `status` of the same space. */
  const neighbourRank = (ticket: Ticket, status: Status, id: string | null): string | null => {
    if (id === null) return null;
    const row = repo.getTicket(id);
    if (!row || row.id === ticket.id || row.space_id !== ticket.spaceId || row.status !== status || row.rank === null) {
      throw conflict(ticket);
    }
    return row.rank;
  };

  const placement = (ticket: Ticket, status: Status, position: DropPosition | null | undefined): RankPosition | null =>
    position
      ? { prev: neighbourRank(ticket, status, position.prevId), next: neighbourRank(ticket, status, position.nextId) }
      : null;

  const requestExternal = (id: string, expectedVersion: number, action: 'agent_starts' | 'merge_pr', actor: Actor) => {
    const current = load(id);
    checkVersion(current, expectedVersion);
    const checked = check(current, getAction(action), actor, contextFor(current), { asRequest: true });
    if (!checked.ok) throw new PpmFailure('REFUSED', checked.refusal.message, { ...checked.refusal });
    throw new PpmFailure('AGENT_NOT_CONFIGURED', 'the agent bridge is not set up yet (PLAN-worca-bridge)');
  };

  const changed = (ticket: Ticket) => deps.onChanged?.({ ticketId: ticket.id, version: ticket.version });

  return {
    // --- spaces and systems ---------------------------------------------------------------------------------------

    listSpaces: (): Space[] => repo.listSpaces().map(toSpace),

    listSystems(spaceId: string): System[] {
      if (!repo.getSpace(spaceId)) throw new PpmFailure('NOT_FOUND', `no space ${spaceId}`);
      return repo.listSystems(spaceId).map(toSystem);
    },

    createSpace(input: { key: string; name: string }): Space {
      if (repo.listSpaces().some((s) => s.key === input.key)) {
        throw new PpmFailure('VALIDATION', `a space with key ${input.key} already exists`);
      }
      const row = { id: newId(), key: input.key, name: input.name.trim(), created_at: now() };
      repo.insertSpace(row);
      return toSpace({ ...row, next_number: 1 });
    },

    /** Minimal until PLAN-github-systems. */
    createSystem(input: { spaceId: string; name: string }): SystemRow {
      if (!repo.getSpace(input.spaceId)) throw new PpmFailure('NOT_FOUND', `no space ${input.spaceId}`);
      const row = { id: newId(), space_id: input.spaceId, name: input.name, created_at: now() };
      repo.insertSystem(row);
      return row;
    },

    // --- reads ----------------------------------------------------------------------------------------------------

    list(spaceId: string): Ticket[] {
      if (!repo.getSpace(spaceId)) throw new PpmFailure('NOT_FOUND', `no space ${spaceId}`);
      return repo.listTickets(spaceId).map(toTicket);
    },

    get(id: string, actor: Actor): TicketDetails {
      const ticket = load(id);
      return { ticket, pr: deps.prSummary?.(ticket) ?? null, ...ticketMoves(ticket, actor, contextFor(ticket)) };
    },

    events(id: string): TicketEvent[] {
      load(id);
      return repo.listEvents(id).map(toEvent);
    },

    /**
     * The board's drop on In progress for an agent-route card, and the Merge button. Both need the agent bridge
     * (plan 7), which starts the worca run or merges on GitHub and only then applies the transition. Until it exists
     * they check what they can (the version, then the workflow, as a request) and answer AGENT_NOT_CONFIGURED.
     */
    requestAgentStart(req: { id: string; expectedVersion: number }, actor: Actor): Ticket {
      return requestExternal(req.id, req.expectedVersion, 'agent_starts', actor);
    },

    mergePr(req: { id: string; expectedVersion: number; method: MergeMethod }, actor: Actor): Ticket {
      return requestExternal(req.id, req.expectedVersion, 'merge_pr', actor);
    },

    // --- writes ---------------------------------------------------------------------------------------------------

    /** A new ticket in Submitted. Its number comes from the space, in the same transaction, so it never repeats. */
    create(input: TicketCreate, actor: Actor): Ticket {
      const ticket = inTransaction(db, () => {
        const space = repo.getSpace(input.spaceId);
        if (!space) throw new PpmFailure('NOT_FOUND', `no space ${input.spaceId}`);
        if (input.systemId !== null && repo.getSystem(input.systemId)?.space_id !== space.id) {
          throw new PpmFailure('NOT_FOUND', `no system ${input.systemId} in space ${space.key}`);
        }
        const number = repo.takeTicketNumber(space.id);
        if (number === null) throw new PpmFailure('NOT_FOUND', `no space ${input.spaceId}`);
        const at = now();
        const id = newId();
        repo.insertTicket({
          id,
          space_id: space.id,
          number,
          title: input.title.trim(),
          description_md: input.descriptionMd,
          type: input.type,
          status: 'submitted',
          route: input.route,
          system_id: input.systemId,
          requester: actor.id,
          owner: input.owner,
          rank: null,
          agent_ask_questions: input.agentAskQuestions ? 1 : 0,
          agent_pr_mode: input.agentPrMode,
          version: 0,
          created_at: at,
          updated_at: at,
        });
        logEvent(id, {
          action: 'created',
          from: null,
          to: 'submitted',
          actorKind: actor.kind,
          actor: actor.id,
          role: actor.kind === 'human' ? 'R' : null,
          payload: {},
          at,
        });
        return load(id);
      });
      changed(ticket);
      return ticket;
    },

    /** Edit fields. The route is editable until the ticket is In progress. An empty change bumps nothing. */
    update(id: string, expectedVersion: number, patch: TicketPatch, actor: Actor): Ticket {
      let didChange = false;
      const ticket = inTransaction(db, () => {
        const current = load(id);
        checkVersion(current, expectedVersion);
        const fields: TicketUpdate = {};
        const names: string[] = [];
        for (const [key, column] of Object.entries(PATCH_COLUMNS) as [keyof TicketPatch, keyof TicketUpdate][]) {
          const value = patch[key];
          if (value === undefined || value === current[key]) continue;
          names.push(key);
          // biome-ignore lint/suspicious/noExplicitAny: column and value come from the same PATCH_COLUMNS entry
          (fields as any)[column] =
            typeof value === 'boolean' ? (value ? 1 : 0) : key === 'title' ? String(value).trim() : value;
        }
        if (names.length === 0) return current;
        if (fields.route !== undefined && !canEditRoute(current.status)) {
          throw new PpmFailure('REFUSED', `the route cannot change once the ticket is ${current.status}`, {
            code: 'ROUTE_LOCKED',
            reason: null,
            message: `route is locked in ${current.status}`,
          });
        }
        if (fields.system_id && repo.getSystem(fields.system_id)?.space_id !== current.spaceId) {
          throw new PpmFailure('NOT_FOUND', `no system ${fields.system_id} in this space`);
        }
        const at = now();
        const next = write(current, fields, at);
        logEvent(id, {
          action: 'edited',
          from: current.status,
          to: current.status,
          actorKind: actor.kind,
          actor: actor.id,
          role: null,
          payload:
            patch.route && patch.route !== current.route
              ? { fields: names, route: { from: current.route, to: patch.route } }
              : { fields: names },
          at,
        });
        didChange = true;
        return next;
      });
      if (didChange) changed(ticket);
      return ticket;
    },

    /**
     * Apply a workflow action: read the row, check the version, run the engine, write with `version = version + 1
     * WHERE version = ?`, append the event, commit, then push `tickets.changed`. A no-op (pr_merged on a Done ticket)
     * writes nothing and returns `event: null`.
     */
    transition(req: TransitionRequest, actor: Actor): { ticket: Ticket; event: TicketEvent | null } {
      const result = inTransaction(db, () => {
        const current = load(req.id);
        checkVersion(current, req.expectedVersion);
        const at = now();
        const applied = apply(current, req.action, req.input ?? {}, actor, contextFor(current), at);
        if (!applied.ok) {
          throw new PpmFailure('REFUSED', applied.refusal.message, { ...applied.refusal });
        }
        if (applied.event === null) return { ticket: current, event: null };

        const to = applied.next.status;
        let rank: string | null = null;
        if (hasManualOrder(to)) {
          try {
            rank = rankOnEntry(repo.lastRank(current.spaceId, to), placement(current, to, req.position));
          } catch (e) {
            if (e instanceof RankError) throw conflict(current);
            throw e;
          }
        }
        const ticket = write(current, { status: to, rank }, at);
        const eventId = logEvent(ticket.id, applied.event);
        const event = toEvent({
          id: eventId,
          ticket_id: ticket.id,
          at,
          actor_kind: applied.event.actorKind,
          actor: applied.event.actor,
          role: applied.event.role,
          action: applied.event.action,
          from_status: applied.event.from,
          to_status: applied.event.to,
          payload_json: JSON.stringify(applied.event.payload),
        });
        return { ticket, event };
      });
      if (result.event) changed(result.ticket);
      return result;
    },

    /** Move a card inside Backlog or Ready, between `prevId` and `nextId` (null at either end). */
    reorder(req: ReorderRequest): Ticket {
      const ticket = inTransaction(db, () => {
        const current = load(req.id);
        checkVersion(current, req.expectedVersion);
        if (!hasManualOrder(current.status)) {
          throw new PpmFailure('REFUSED', `${current.status} has no manual order`, {
            code: 'NO_MANUAL_ORDER',
            reason: null,
            message: `${current.status} sorts by last change`,
          });
        }
        let rank: string;
        try {
          const at = placement(current, current.status, { prevId: req.prevId, nextId: req.nextId });
          rank = rankBetween(at?.prev ?? null, at?.next ?? null);
        } catch (e) {
          if (e instanceof RankError) throw conflict(current);
          throw e;
        }
        return write(current, { rank }, now());
      });
      changed(ticket);
      return ticket;
    },
  };
}
