/**
 * Pure predicates on what the engine knows about a ticket's surroundings. No I/O: the caller builds the context
 * (the system's worca health from PLAN-github-systems, the PR state from plan 7) and passes it in.
 */
import type { GuardId } from './actions';
import type { PrState, Route } from './statuses';

export interface SystemHealth {
  /** True when worca can run on this system's clone. */
  ready: boolean;
  /** Why not, in a word, when `ready` is false. */
  reason?: string;
}

export interface WorkflowSystem {
  id: string;
  /** Missing until PLAN-github-systems adds health checks; missing means not ready. */
  health?: SystemHealth | null;
}

export interface WorkflowContext {
  /** The ticket's system, or null when it has none. */
  system: WorkflowSystem | null;
  /** The ticket's PR, or null when it has none. Filled in by plan 7; null until then. */
  pr: { state: PrState } | null;
}

export const EMPTY_CONTEXT: WorkflowContext = { system: null, pr: null };

export const GUARD_REASONS = [
  /** Agent route, but the ticket has no system. */
  'NO_SYSTEM',
  /** The system has no worca health yet (PLAN-github-systems not run, or never checked). */
  'NOT_CONFIGURED',
  /** The system was checked and worca cannot run there. */
  'NOT_READY',
  /** Merge needs an open PR. */
  'NO_OPEN_PR',
  /** Mark done is refused while a PR is open: Done must come from the merge. */
  'PR_OPEN',
  /** The ticket has no PR at all. */
  'NO_PR',
] as const;
export type GuardReason = (typeof GUARD_REASONS)[number];

export type GuardResult = { ok: true } | { ok: false; reason: GuardReason };

const OK: GuardResult = { ok: true };
const no = (reason: GuardReason): GuardResult => ({ ok: false, reason });

/** Whether worca can run on `system`. A missing health value means not ready (NOT_CONFIGURED). */
export function agentRouteReady(system: WorkflowSystem | null): GuardResult {
  if (!system) return no('NO_SYSTEM');
  if (system.health == null) return no('NOT_CONFIGURED');
  return system.health.ready ? OK : no('NOT_READY');
}

type Guard = (ticket: { route: Route }, ctx: WorkflowContext) => GuardResult;

export const GUARDS: Record<GuardId, Guard> = {
  /** Only the agent route needs a worca-ready system; a person-route ticket always passes. */
  agentRouteReady: (ticket, ctx) => (ticket.route === 'agent' ? agentRouteReady(ctx.system) : OK),
  hasOpenPr: (_ticket, ctx) => (ctx.pr?.state === 'open' ? OK : no('NO_OPEN_PR')),
  noOpenPr: (_ticket, ctx) => (ctx.pr?.state === 'open' ? no('PR_OPEN') : OK),
  hasPr: (_ticket, ctx) => (ctx.pr ? OK : no('NO_PR')),
};

/** Run `guards` in order; the first refusal wins. */
export function checkGuards(guards: readonly GuardId[], ticket: { route: Route }, ctx: WorkflowContext): GuardResult {
  for (const id of guards) {
    const result = GUARDS[id](ticket, ctx);
    if (!result.ok) return result;
  }
  return OK;
}
