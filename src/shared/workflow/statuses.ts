/**
 * The vocabulary of the ticket workflow: statuses, routes, roles and actor kinds.
 *
 * Plain data, no I/O. The rest of the engine (actions, guards, machine, board) and the zod contract in api.ts build on
 * these unions, so a new status is added here once.
 */

/** In the order the board shows its columns, left to right. `rejected` sits last, outside the main flow. */
export const STATUSES = [
  'submitted',
  'needs_info',
  'backlog',
  'ready',
  'in_progress',
  'needs_human',
  'in_review',
  'done',
  'rejected',
] as const;
export type Status = (typeof STATUSES)[number];

/** Who does the work: worca (`agent`) or a person. Chosen at creation ("Who does this?"). */
export const ROUTES = ['agent', 'person'] as const;
export type Route = (typeof ROUTES)[number];

/** R = requester, A = approver, O = owner. One person may hold all three (PLANS.md, assumption 1). */
export const ROLES = ['R', 'A', 'O'] as const;
export type Role = (typeof ROLES)[number];

/** `agent` is worca; `system` is PPM itself noticing something outside (e.g. a merge on GitHub). */
export const ACTOR_KINDS = ['human', 'agent', 'system'] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];

export const TICKET_TYPES = ['feature', 'bug', 'improvement', 'chore'] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

export const PR_STATES = ['open', 'closed', 'merged'] as const;
export type PrState = (typeof PR_STATES)[number];

/** Board columns, left to right. Same as STATUSES; kept separate so the board can drop or reorder columns later. */
export const COLUMN_ORDER: readonly Status[] = STATUSES;

/** Statuses a ticket on this route can ever be in. `needs_human` exists only on the agent route. */
export const statusesForRoute = (route: Route): readonly Status[] =>
  route === 'agent' ? STATUSES : STATUSES.filter((s) => s !== 'needs_human');

/** The route is chosen at creation and stays editable until the ticket is In progress. */
const ROUTE_EDITABLE: ReadonlySet<Status> = new Set<Status>([
  'submitted',
  'needs_info',
  'backlog',
  'ready',
  'rejected',
]);
export const canEditRoute = (status: Status): boolean => ROUTE_EDITABLE.has(status);

export const isStatus = (value: unknown): value is Status =>
  typeof value === 'string' && (STATUSES as readonly string[]).includes(value);
