/**
 * Pure predicates on what the engine knows about a ticket's surroundings. No I/O: the caller builds the context
 * (the system's worca health from PLAN-github-systems, the PR state from plan 7) and passes it in.
 */
import { HEALTH_CODES, isHealthCode } from '../systems';
import type { GuardId } from './actions';
import type { PrState, Route } from './statuses';

export interface SystemHealth {
  /** True when worca can run on this system's clone. */
  ready: boolean;
  /** Why not, when `ready` is false: the first health code (shared/systems.ts), e.g. EMPTY_REPO. */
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
  /** The ticket's PR, or null when it has none. */
  pr: { state: PrState } | null;
  /** Whether the agent's run is going right now (not waiting for an answer, paused or over). Missing: not known. */
  agentAtWork?: boolean;
  /** Whether worca has the ticket's run going, waiting for an answer included. */
  agentStarted?: boolean;
}

export const EMPTY_CONTEXT: WorkflowContext = { system: null, pr: null };

export const GUARD_REASONS = [
  /** Agent route, but the ticket has no system. */
  'NO_SYSTEM',
  /** The system has no worca health yet (PLAN-github-systems not run, or never checked). */
  'NOT_CONFIGURED',
  /** The system was checked and worca cannot run there, for a reason the health check did not name. */
  'NOT_READY',
  /** Checked and not ready: the first health reason (NOT_CLONED, EMPTY_REPO, NO_PUSH, …), so the UI can say why. */
  ...HEALTH_CODES,
  /** Merge needs an open PR. */
  'NO_OPEN_PR',
  /** Mark done is refused while a PR is open: Done must come from the merge. */
  'PR_OPEN',
  /** The ticket has no PR at all. */
  'NO_PR',
  /** The agent waits for an answer, or has stopped: moving the card would not make it work. */
  'AGENT_NOT_AT_WORK',
] as const;
export type GuardReason = (typeof GUARD_REASONS)[number];

export type GuardResult = { ok: true } | { ok: false; reason: GuardReason };

const OK: GuardResult = { ok: true };
const no = (reason: GuardReason): GuardResult => ({ ok: false, reason });

/**
 * Whether worca can run on `system`: its health says ready. A missing health value means not ready
 * (NOT_CONFIGURED); a failed check refuses with its first reason, which the dimmed Ready column shows.
 */
export function agentRouteReady(system: WorkflowSystem | null): GuardResult {
  if (!system) return no('NO_SYSTEM');
  if (system.health == null) return no('NOT_CONFIGURED');
  if (system.health.ready) return OK;
  return no(isHealthCode(system.health.reason) ? system.health.reason : 'NOT_READY');
}

type Guard = (ticket: { route: Route }, ctx: WorkflowContext) => GuardResult;

export const GUARDS: Record<GuardId, Guard> = {
  /** Only the agent route needs a worca-ready system; a person-route ticket always passes. */
  agentRouteReady: (ticket, ctx) =>
    // A run that is already going: a health check that fails now must not leave its ticket behind in Ready.
    ticket.route === 'agent' && ctx.agentStarted !== true ? agentRouteReady(ctx.system) : OK,
  hasOpenPr: (_ticket, ctx) => (ctx.pr?.state === 'open' ? OK : no('NO_OPEN_PR')),
  noOpenPr: (_ticket, ctx) => (ctx.pr?.state === 'open' ? no('PR_OPEN') : OK),
  hasPr: (_ticket, ctx) => (ctx.pr ? OK : no('NO_PR')),
  /** Needs human → In progress follows the run: answering (in PPM or in worca) is what sets it going. */
  agentAtWork: (_ticket, ctx) => (ctx.agentAtWork === false ? no('AGENT_NOT_AT_WORK') : OK),
};

/** Run `guards` in order; the first refusal wins. */
export function checkGuards(guards: readonly GuardId[], ticket: { route: Route }, ctx: WorkflowContext): GuardResult {
  for (const id of guards) {
    const result = GUARDS[id](ticket, ctx);
    if (!result.ok) return result;
  }
  return OK;
}
