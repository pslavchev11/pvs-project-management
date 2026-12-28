/**
 * The Workflow diagram as data: one entry per arrow. See opusPlans/PLAN-ticket-workflow-engine.md for the table this
 * mirrors, and PLANS.md for the confirmed decisions. Changing a rule means changing one entry here.
 */
import type { ActorKind, Role, Route, Status } from './statuses';

export const ACTION_IDS = [
  'approve',
  'reject',
  'reopen',
  'ask_for_info',
  'answered',
  'mark_ready',
  'back_to_backlog',
  'agent_starts',
  'stuck_ask_human',
  'agent_answered',
  'retry',
  'rework',
  'pr_opened',
  'start_work',
  'send_to_review',
  'merge_pr',
  'pr_merged',
  'request_changes',
  'mark_done',
] as const;
export type ActionId = (typeof ACTION_IDS)[number];

/** Text an action needs from the person taking it. Empty or whitespace-only text counts as missing. */
export const REQUIREMENTS = ['question', 'answer', 'feedback'] as const;
export type Requirement = (typeof REQUIREMENTS)[number];

/** Pure checks on the ticket context, implemented in guards.ts. */
export const GUARD_IDS = ['agentRouteReady', 'hasOpenPr', 'noOpenPr', 'hasPr', 'agentAtWork'] as const;
export type GuardId = (typeof GUARD_IDS)[number];

export interface ActionDef {
  readonly id: ActionId;
  readonly from: readonly Status[];
  readonly to: Status;
  /** Roles that may take it, for a human actor. Empty when no human applies it. */
  readonly roles: readonly Role[];
  /** Who applies the change. */
  readonly actorKinds: readonly ActorKind[];
  readonly routes: readonly Route[];
  /** Narrower routes for some `from` statuses, e.g. ask_for_info from Ready only on the agent route. */
  readonly routesFrom?: Partial<Record<Status, readonly Route[]>>;
  readonly requires: readonly Requirement[];
  readonly guards: readonly GuardId[];
  /**
   * A human with one of these roles may *request* the action (e.g. by dropping a card), but only the actor kinds
   * above apply it. Used by agent_starts: the status changes only once the run has really started (plan 7).
   */
  readonly requestableBy?: readonly Role[];
  /**
   * The status changes only after something outside PPM confirms it (worca started the run, GitHub merged the PR).
   * The board must not move the card optimistically.
   */
  readonly confirmedExternally?: boolean;
  /** Taking it while the ticket is already in one of these statuses does nothing and is not an error. */
  readonly noopFrom?: readonly Status[];
}

const ANY: readonly Route[] = ['agent', 'person'];
const AGENT: readonly Route[] = ['agent'];
const PERSON: readonly Route[] = ['person'];
const HUMAN: readonly ActorKind[] = ['human'];

// biome-ignore format: one row per arrow reads like the table in the plan
export const ACTIONS: readonly ActionDef[] = [
  { id: 'approve', from: ['submitted'], to: 'backlog', roles: ['A'], actorKinds: HUMAN, routes: ANY, requires: [], guards: [] },
  { id: 'reject', from: ['submitted'], to: 'rejected', roles: ['A'], actorKinds: HUMAN, routes: ANY, requires: [], guards: [] },
  { id: 'reopen', from: ['rejected'], to: 'submitted', roles: ['A'], actorKinds: HUMAN, routes: ANY, requires: [], guards: [] },
  {
    id: 'ask_for_info',
    from: ['submitted', 'backlog', 'ready'],
    to: 'needs_info',
    roles: ['A'],
    actorKinds: HUMAN,
    routes: ANY,
    // As drawn: the Ready → Needs info arrow leaves only the agent-route Ready box.
    routesFrom: { ready: AGENT },
    requires: ['question'],
    guards: [],
  },
  // Confirmed: an answer always goes back to Submitted and needs approval again, even from a ticket that was Ready.
  { id: 'answered', from: ['needs_info'], to: 'submitted', roles: ['R', 'A'], actorKinds: HUMAN, routes: ANY, requires: ['answer'], guards: [] },
  { id: 'mark_ready', from: ['backlog'], to: 'ready', roles: ['A'], actorKinds: HUMAN, routes: ANY, requires: [], guards: ['agentRouteReady'] },
  { id: 'back_to_backlog', from: ['ready'], to: 'backlog', roles: ['A'], actorKinds: HUMAN, routes: ANY, requires: [], guards: [] },
  {
    id: 'agent_starts',
    from: ['ready'],
    to: 'in_progress',
    roles: [],
    actorKinds: ['agent'],
    routes: AGENT,
    requires: [],
    guards: ['agentRouteReady'],
    requestableBy: ['A'],
    confirmedExternally: true,
  },
  { id: 'stuck_ask_human', from: ['in_progress'], to: 'needs_human', roles: [], actorKinds: ['agent'], routes: AGENT, requires: [], guards: [] },
  // Confirmed: answering the agent's question inside PPM sends the agent back to work.
  { id: 'agent_answered', from: ['needs_human'], to: 'in_progress', roles: ['A'], actorKinds: HUMAN, routes: AGENT, requires: [], guards: ['agentAtWork'] },
  { id: 'retry', from: ['needs_human'], to: 'ready', roles: ['A'], actorKinds: HUMAN, routes: AGENT, requires: [], guards: [] },
  { id: 'rework', from: ['needs_human'], to: 'needs_info', roles: ['A'], actorKinds: HUMAN, routes: AGENT, requires: ['question'], guards: [] },
  { id: 'pr_opened', from: ['in_progress'], to: 'in_review', roles: [], actorKinds: ['agent'], routes: AGENT, requires: [], guards: [] },
  { id: 'start_work', from: ['ready'], to: 'in_progress', roles: ['A', 'O'], actorKinds: HUMAN, routes: PERSON, requires: [], guards: [] },
  { id: 'send_to_review', from: ['in_progress'], to: 'in_review', roles: ['A', 'O'], actorKinds: HUMAN, routes: PERSON, requires: [], guards: [] },
  // The Merge button. Plan 7 merges on GitHub first and applies this only after GitHub confirms.
  {
    id: 'merge_pr',
    from: ['in_review'],
    to: 'done',
    roles: ['A'],
    actorKinds: HUMAN,
    routes: ANY,
    requires: [],
    guards: ['hasOpenPr'],
    confirmedExternally: true,
  },
  // Confirmed: a merge made on GitHub is noticed by PPM. Arriving on a ticket that is already Done is a silent no-op.
  { id: 'pr_merged', from: ['in_review'], to: 'done', roles: [], actorKinds: ['system'], routes: ANY, requires: [], guards: ['hasPr'], noopFrom: ['done'] },
  // Confirmed: route kept; on the agent route the PR stays open and the next run works on the same PR branch.
  { id: 'request_changes', from: ['in_review'], to: 'ready', roles: ['A'], actorKinds: HUMAN, routes: ANY, requires: ['feedback'], guards: [] },
  // Only without an open PR, so Done never leaves a PR hanging. Otherwise Done comes only from a merge.
  { id: 'mark_done', from: ['in_review'], to: 'done', roles: ['A', 'O'], actorKinds: HUMAN, routes: ANY, requires: [], guards: ['noOpenPr'] },
];

const BY_ID = new Map<ActionId, ActionDef>(ACTIONS.map((a) => [a.id, a]));

export const getAction = (id: ActionId): ActionDef => {
  const action = BY_ID.get(id);
  if (!action) throw new Error(`unknown action ${id}`);
  return action;
};

export const isActionId = (value: unknown): value is ActionId =>
  typeof value === 'string' && BY_ID.has(value as ActionId);

/** The routes on which `action` may leave `from`. */
export const routesFor = (action: ActionDef, from: Status): readonly Route[] =>
  action.routesFrom?.[from] ?? action.routes;
