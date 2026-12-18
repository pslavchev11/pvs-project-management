/**
 * The workflow engine: which actions an actor may take on a ticket, and what applying one does. Pure: no I/O and no
 * clock (the caller passes `now`), so the main process, the browser mock and the tests all run the same rules.
 */
import { ACTIONS, type ActionDef, type ActionId, getAction, isActionId, type Requirement, routesFor } from './actions';
import { checkGuards, type GuardReason, type WorkflowContext } from './guards';
import type { ActorKind, Role, Route, Status } from './statuses';

export type Actor =
  | { kind: 'human'; id: string; roles: readonly Role[] }
  | { kind: 'agent'; id: string }
  | { kind: 'system'; id: string };

/** The one local user (PLANS.md, assumption 1): holds every role, no sign-in. */
export const LOCAL_USER_ID = 'me';
export const localHuman = (id: string = LOCAL_USER_ID): Actor => ({ kind: 'human', id, roles: ['R', 'A', 'O'] });

/** The part of a ticket the engine reads and writes. */
export interface WorkflowTicket {
  status: Status;
  route: Route;
  /** Fractional index inside Backlog/Ready; null elsewhere. */
  rank: string | null;
}

export type ActionInput = { [K in Requirement]?: string | undefined };

export const REFUSAL_CODES = [
  'UNKNOWN_ACTION',
  /** The ticket is not in a status this action leaves from. */
  'WRONG_STATUS',
  /** The action does not exist on the ticket's route (from its current status). */
  'WRONG_ROUTE',
  /** Wrong kind of actor, e.g. a human trying an agent-only action. */
  'WRONG_ACTOR',
  /** A human without any of the action's roles. */
  'WRONG_ROLE',
  /** A guard refused; `reason` says which. */
  'GUARD',
  /** Required text (question, answer, feedback) missing or only whitespace; `reason` names the field. */
  'MISSING_INPUT',
] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];

export interface Refusal {
  code: RefusalCode;
  /** The guard reason, the missing field, or null. */
  reason: GuardReason | Requirement | null;
  message: string;
}

export type Check = { ok: true; role: Role | null } | { ok: false; refusal: Refusal };

export interface WorkflowEvent {
  action: ActionId;
  from: Status;
  to: Status;
  actorKind: ActorKind;
  actor: string;
  role: Role | null;
  /** The trimmed required text, e.g. `{ question: '…' }`. */
  payload: Partial<Record<Requirement, string>>;
  at: string;
}

export type ApplyResult<T extends WorkflowTicket> =
  | { ok: true; next: T; event: WorkflowEvent }
  /** Nothing to do (e.g. pr_merged on a ticket that is already Done): no change, no event. */
  | { ok: true; noop: true; next: T; event: null }
  | { ok: false; refusal: Refusal };

const refuse = (code: RefusalCode, message: string, reason: Refusal['reason'] = null): Check => ({
  ok: false,
  refusal: { code, reason, message },
});

export interface CheckOptions {
  /**
   * Check whether a human may *request* the action (see ActionDef.requestableBy) rather than apply it. Used for the
   * board drop on In progress for an agent-route card.
   */
  asRequest?: boolean;
}

/**
 * Whether `actor` may take `action` on `ticket` now. Checks in a fixed order, so the refusal code is predictable:
 * status, route, actor kind, role, guards. Required text is checked only by `apply`.
 */
export function check(
  ticket: WorkflowTicket,
  action: ActionDef,
  actor: Actor,
  ctx: WorkflowContext,
  options: CheckOptions = {},
): Check {
  if (!action.from.includes(ticket.status)) {
    return refuse('WRONG_STATUS', `${action.id} does not leave ${ticket.status}`);
  }
  if (!routesFor(action, ticket.status).includes(ticket.route)) {
    return refuse('WRONG_ROUTE', `${action.id} is not on the ${ticket.route} route from ${ticket.status}`);
  }

  let role: Role | null = null;
  const requested = options.asRequest === true && actor.kind === 'human' && action.requestableBy !== undefined;
  if (requested) {
    role = action.requestableBy?.find((r) => actor.roles.includes(r)) ?? null;
    if (!role) return refuse('WRONG_ROLE', `${action.id} needs one of the roles ${action.requestableBy?.join(', ')}`);
  } else {
    if (!action.actorKinds.includes(actor.kind)) {
      return refuse('WRONG_ACTOR', `${action.id} is taken by ${action.actorKinds.join('/')}, not ${actor.kind}`);
    }
    if (actor.kind === 'human') {
      role = action.roles.find((r) => actor.roles.includes(r)) ?? null;
      if (!role) return refuse('WRONG_ROLE', `${action.id} needs one of the roles ${action.roles.join(', ')}`);
    }
  }

  const guard = checkGuards(action.guards, ticket, ctx);
  if (!guard.ok) return refuse('GUARD', `${action.id} refused: ${guard.reason}`, guard.reason);
  return { ok: true, role };
}

/** Same as `check`, by id; an unknown id is refused rather than thrown. */
export function checkAction(
  ticket: WorkflowTicket,
  actionId: string,
  actor: Actor,
  ctx: WorkflowContext,
  options: CheckOptions = {},
): Check {
  if (!isActionId(actionId)) return refuse('UNKNOWN_ACTION', `unknown action ${actionId}`);
  return check(ticket, getAction(actionId), actor, ctx, options);
}

/** The actions `actor` may apply to `ticket` now, in table order. */
export function availableActions(ticket: WorkflowTicket, actor: Actor, ctx: WorkflowContext): ActionDef[] {
  return ACTIONS.filter((a) => check(ticket, a, actor, ctx).ok);
}

/**
 * Apply `actionId`: check it is available, validate the required text, and return the next ticket plus the event to
 * record. The next ticket has the new status and, when the status changed, `rank: null` (the caller places it in a
 * manually ordered column, see rank.ts).
 */
export function apply<T extends WorkflowTicket>(
  ticket: T,
  actionId: string,
  input: ActionInput,
  actor: Actor,
  ctx: WorkflowContext,
  now: string,
): ApplyResult<T> {
  if (!isActionId(actionId)) return { ok: false, refusal: { code: 'UNKNOWN_ACTION', reason: null, message: actionId } };
  const action = getAction(actionId);

  if (action.noopFrom?.includes(ticket.status) && action.actorKinds.includes(actor.kind)) {
    return { ok: true, noop: true, next: ticket, event: null };
  }

  const checked = check(ticket, action, actor, ctx);
  if (!checked.ok) return checked;

  const payload: WorkflowEvent['payload'] = {};
  for (const field of action.requires) {
    const text = input[field]?.trim() ?? '';
    if (text === '') {
      return { ok: false, refusal: { code: 'MISSING_INPUT', reason: field, message: `${action.id} needs ${field}` } };
    }
    payload[field] = text;
  }

  const moved = action.to !== ticket.status;
  return {
    ok: true,
    next: { ...ticket, status: action.to, rank: moved ? null : ticket.rank },
    event: {
      action: action.id,
      from: ticket.status,
      to: action.to,
      actorKind: actor.kind,
      actor: actor.id,
      role: checked.role,
      payload,
      at: now,
    },
  };
}
