/**
 * Drag-and-drop rules for the board, derived from the action table. A column is a drop target when exactly one human
 * action gets the card there; the other columns are dimmed, with a reason when an action exists but is refused.
 */
import { ACTIONS, type ActionDef, type ActionId, type Requirement, routesFor } from './actions';
import { checkGuards, type WorkflowContext } from './guards';
import { type Actor, check, type Refusal, type WorkflowTicket } from './machine';
import type { Route, Status } from './statuses';

/** Actions a human can start from the board: ones a human applies, plus ones a human requests (agent_starts). */
export const isHumanAction = (action: ActionDef): boolean =>
  action.actorKinds.includes('human') || action.requestableBy !== undefined;

const HUMAN_ACTIONS = ACTIONS.filter(isHumanAction);

export interface DropTarget {
  action: ActionId;
  /** `request`: the drop asks someone else to act (agent_starts); the card stays where it is until confirmed. */
  mode: 'apply' | 'request';
  /** False when the card must not move until something outside PPM confirms (worca run started, GitHub merge). */
  optimistic: boolean;
  /** Text the board must ask for before applying. */
  requires: readonly Requirement[];
}

export interface DropTargets {
  targets: Map<Status, DropTarget>;
  /** Columns a human action leads to, but which are refused now (wrong role or a guard): for the dimmed tooltip. */
  refused: Map<Status, { action: ActionId; refusal: Refusal }>;
}

const toTarget = (action: ActionDef): DropTarget => ({
  action: action.id,
  mode: action.actorKinds.includes('human') ? 'apply' : 'request',
  optimistic: action.confirmedExternally !== true,
  requires: action.requires,
});

/** The columns `actor` may drop `ticket` on, each with the action it means. */
export function dropTargets(ticket: WorkflowTicket, actor: Actor, ctx: WorkflowContext): DropTargets {
  const targets = new Map<Status, DropTarget>();
  const refused = new Map<Status, { action: ActionId; refusal: Refusal }>();
  for (const action of HUMAN_ACTIONS) {
    if (action.to === ticket.status) continue;
    const checked = check(ticket, action, actor, ctx, { asRequest: true });
    if (checked.ok) {
      const existing = targets.get(action.to);
      if (existing) throw new Error(`ambiguous drop on ${action.to}: ${existing.action} and ${action.id}`);
      targets.set(action.to, toTarget(action));
    } else if (checked.refusal.code === 'WRONG_ROLE' || checked.refusal.code === 'GUARD') {
      if (!refused.has(action.to)) refused.set(action.to, { action: action.id, refusal: checked.refusal });
    }
  }
  for (const status of targets.keys()) refused.delete(status);
  return { targets, refused };
}

/**
 * Every human action that moves a `route` card from `from` to `to` and passes its guards in `ctx`. Roles are not
 * considered: this is about which action a drop means, not whether this person may take it.
 */
export function humanActionsFor(from: Status, to: Status, route: Route, ctx: WorkflowContext): ActionDef[] {
  return HUMAN_ACTIONS.filter(
    (a) =>
      a.to === to &&
      a.from.includes(from) &&
      routesFor(a, from).includes(route) &&
      checkGuards(a.guards, { route }, ctx).ok,
  );
}

/** The one human action a drop from `from` to `to` means, or null. Throws if the table makes it ambiguous. */
export function humanActionFor(from: Status, to: Status, route: Route, ctx: WorkflowContext): ActionId | null {
  const found = humanActionsFor(from, to, route, ctx);
  if (found.length > 1) throw new Error(`ambiguous: ${found.map((a) => a.id).join(', ')} all go ${from} → ${to}`);
  return found[0]?.id ?? null;
}

export interface ActionOptionView {
  action: ActionId;
  to: Status;
  requires: Requirement[];
  mode: 'apply' | 'request';
  optimistic: boolean;
  refusal: Refusal | null;
}

export interface TicketMovesView {
  actions: ActionOptionView[];
  drops: {
    targets: (DropTarget & { status: Status; requires: Requirement[] })[];
    refused: { status: Status; action: ActionId; refusal: Refusal }[];
  };
}

/**
 * What the ticket drawer and the board need, as plain JSON: the human actions from the ticket's current status on its
 * route (each available, or refused with the reason), and the drop targets. Main and the browser mock both answer
 * `tickets.get` with this, so the renderer never needs the context (system health, PR state) itself.
 */
export function ticketMoves(ticket: WorkflowTicket, actor: Actor, ctx: WorkflowContext): TicketMovesView {
  const actions = HUMAN_ACTIONS.filter(
    (a) => a.from.includes(ticket.status) && routesFor(a, ticket.status).includes(ticket.route),
  ).map((a): ActionOptionView => {
    const checked = check(ticket, a, actor, ctx, { asRequest: true });
    const target = toTarget(a);
    return {
      action: a.id,
      to: a.to,
      requires: [...a.requires],
      mode: target.mode,
      optimistic: target.optimistic,
      refusal: checked.ok ? null : checked.refusal,
    };
  });
  const { targets, refused } = dropTargets(ticket, actor, ctx);
  return {
    actions,
    drops: {
      targets: [...targets].map(([status, t]) => ({ ...t, status, requires: [...t.requires] })),
      refused: [...refused].map(([status, r]) => ({ status, ...r })),
    },
  };
}
