/**
 * What a worca signal means for a run, and what a run means for its ticket. Pure, and safe to repeat: worca replays
 * frames, and the reconciler reads the same facts again every few minutes, so everything here compares with the
 * state the row or the ticket is already in. The ticket side only ever names workflow actions; the engine decides.
 */
import { isActiveState, PAUSE_DRAIN } from '../../shared/agents';
import type { ActionId } from '../../shared/workflow/actions';
import type { Status } from '../../shared/workflow/statuses';
import { type Frame, type ListedRun, toIso, type WorcaQuestion } from '../worca/contract';
import type { AgentRunPatch, AgentRunRow } from './repo';

export type RunSignal =
  /** worca took the start (or the resume, which knows its pipeline). */
  | { type: 'accepted'; runId: string; pipelineId: string | null }
  /** From `hello`: the run is alive in the current server. */
  | { type: 'live'; runId: string; pipelineId: string; question: WorcaQuestion | null }
  | Exclude<Frame, { type: 'hello' | 'run-created' | 'title' }>
  /** From worca's database, through the CLI. */
  | { type: 'listed'; run: ListedRun };

export interface Mapped {
  patch: AgentRunPatch;
  /** worca finished the work: find the PR, or push to it, before the run counts as done. */
  finish: boolean;
}

const NOTHING: Mapped = { patch: {}, finish: false };
const only = (patch: AgentRunPatch): Mapped => ({ patch, finish: false });

export const pendingQuestion = (run: AgentRunRow): WorcaQuestion | null =>
  run.pending_question_json ? (JSON.parse(run.pending_question_json) as WorcaQuestion) : null;

const storeQuestion = (q: WorcaQuestion): string =>
  JSON.stringify({ id: q.id, kind: q.kind, agent: q.agent, questions: q.questions ?? null });

const NOT_PAUSED = { pause_reason: null, pause_detail: null, limit_reset_at: null } as const;
const NOT_LIVE = { live_run_id: null, step: null } as const;

/** The run is going (again). With a question still open it is waiting: worca asks it again after a restart. */
const going = (run: AgentRunRow, at: string): AgentRunPatch =>
  run.state === 'running' || run.state === 'waiting'
    ? {}
    : {
        ...NOT_PAUSED,
        state: run.pending_question_json ? 'waiting' : 'running',
        problem: null,
        error_text: null,
        started_at: run.started_at ?? at,
      };

const asked = (q: WorcaQuestion, runId: string): AgentRunPatch => ({
  ...NOT_PAUSED,
  state: 'waiting',
  live_run_id: runId,
  pending_question_json: storeQuestion(q),
});

interface Ending {
  status: string;
  reason: string | null;
  detail: string | null;
  limitResetAt: string | null;
}

/** `done`, or the same news read later from worca's database. */
function ended(run: AgentRunRow, e: Ending, at: string): Mapped {
  switch (e.status) {
    case 'done':
      return { patch: { ...NOT_PAUSED, state: 'running', step: null, pending_question_json: null }, finish: true };
    case 'paused':
    case 'interrupted':
      return only({
        ...NOT_LIVE,
        state: e.status,
        pause_reason: e.reason,
        pause_detail: e.detail,
        limit_reset_at: e.limitResetAt,
        // worca comes back from a drain by itself and asks the same question again: keep it until then.
        pending_question_json: e.reason === PAUSE_DRAIN ? run.pending_question_json : null,
      });
    case 'stopped':
    case 'error':
      return only({ ...NOT_PAUSED, ...NOT_LIVE, state: e.status, pending_question_json: null, ended_at: at });
    default:
      return NOTHING;
  }
}

export function mapSignal(run: AgentRunRow, signal: RunSignal, ctx: { bootId: string | null; now: string }): Mapped {
  if (!isActiveState(run.state)) return NOTHING;
  switch (signal.type) {
    case 'accepted':
      return only({
        live_run_id: signal.runId,
        boot_id: ctx.bootId,
        pipeline_id: run.pipeline_id ?? signal.pipelineId,
        started_at: run.started_at ?? ctx.now,
      });

    case 'live': {
      const base: AgentRunPatch = {
        pipeline_id: run.pipeline_id ?? signal.pipelineId,
        live_run_id: signal.runId,
        boot_id: ctx.bootId,
      };
      if (signal.question) return only({ ...base, ...asked(signal.question, signal.runId) });
      // The same live run without a question: it was answered while PPM was not listening. A new live run has only
      // just been resumed, and will ask again.
      if (run.state === 'waiting' && run.live_run_id === signal.runId) {
        return only({ ...base, state: 'running', pending_question_json: null });
      }
      return only({ ...base, ...going(run, ctx.now) });
    }

    case 'state':
      return only({
        live_run_id: signal.runId,
        boot_id: ctx.bootId,
        ...(signal.id && !run.pipeline_id ? { pipeline_id: signal.id } : {}),
        ...(signal.totalCostUsd !== null ? { cost_usd: signal.totalCostUsd } : {}),
        ...(signal.totalActiveMs !== null ? { active_ms: Math.round(signal.totalActiveMs) } : {}),
        ...(signal.branch?.feature ? { feature_branch: signal.branch.feature } : {}),
        ...(signal.status === 'running' ? going(run, ctx.now) : {}),
      });

    case 'exec':
      return signal.status === 'start' && signal.agentKey ? only({ step: signal.agentKey }) : NOTHING;

    case 'question':
      return only(asked(signal, signal.runId));

    case 'question-resolved':
      // A pause or a stop also ends the question; the `done` frame that follows says so.
      if (pendingQuestion(run)?.id !== signal.id || signal.reason === 'paused' || signal.reason === 'stopped') {
        return NOTHING;
      }
      return only({ state: 'running', pending_question_json: null });

    case 'error':
      return signal.message ? only({ error_text: signal.message }) : NOTHING;

    case 'done':
      return ended(run, { ...signal, limitResetAt: toIso(signal.limitResetAt) }, ctx.now);

    case 'listed': {
      const r = signal.run;
      const facts: AgentRunPatch = {
        pipeline_id: run.pipeline_id ?? r.id,
        ...(r.totalCostUsd !== null ? { cost_usd: r.totalCostUsd } : {}),
        ...(r.totalActiveMs !== null ? { active_ms: Math.round(r.totalActiveMs) } : {}),
        ...(r.branch ? { feature_branch: r.branch } : {}),
      };
      if (r.status === 'paused' || r.status === 'interrupted') {
        // Already on its way back: queued to resume, or the resume has been sent.
        if (run.state === 'queued' || run.state === 'starting') return only(facts);
      }
      const resetAt = toIso(r.limitResetAt);
      const end = ended(
        run,
        { status: r.status, reason: r.pauseReason, detail: r.pauseDetail, limitResetAt: resetAt },
        ctx.now,
      );
      if (end.finish || Object.keys(end.patch).length > 0) return { ...end, patch: { ...facts, ...end.patch } };
      return only({ ...facts, ...(r.status === 'running' ? going(run, ctx.now) : {}) });
    }
  }
}

// --- the ticket --------------------------------------------------------------------------------------------------

/** Why the ticket needs a person: the event's `reason`. */
export type StuckReason =
  'QUESTION' | 'PAUSED' | 'INTERRUPTED' | 'STOPPED' | 'ERROR' | NonNullable<AgentRunRow['problem']>;

export interface TicketStep {
  action: Extract<ActionId, 'agent_starts' | 'stuck_ask_human' | 'agent_answered' | 'pr_opened'>;
  note: Record<string, string | number | boolean>;
}

function stuck(run: AgentRunRow): TicketStep | null {
  const step = (reason: StuckReason, detail?: string | null): TicketStep => ({
    action: 'stuck_ask_human',
    note: { reason, attempt: run.attempt, ...(detail ? { detail } : {}) },
  });
  switch (run.state) {
    case 'waiting':
      return step(
        'QUESTION',
        pendingQuestion(run)
          ?.questions?.map((q) => q.question)
          .join('\n'),
      );
    case 'paused':
      // worca resumes a drained run by itself at its next start; service.ts gives up on that after a while.
      return run.pause_reason === PAUSE_DRAIN ? null : step('PAUSED', run.pause_detail ?? run.pause_reason);
    case 'interrupted':
      return step('INTERRUPTED');
    case 'stopped':
      return step('STOPPED');
    case 'error':
      return step(run.problem ?? 'ERROR', run.error_text);
    case 'done':
      return run.problem ? step(run.problem, run.error_text) : null;
    default:
      return null;
  }
}

/** The agent is going. `starting` counts once worca has said yes. */
export const isAtWork = (run: Pick<AgentRunRow, 'state' | 'live_run_id'>): boolean =>
  run.state === 'running' || (run.state === 'starting' && run.live_run_id !== null);

/** worca has the run going; it may be waiting for an answer. */
export const hasStarted = (run: Pick<AgentRunRow, 'state' | 'live_run_id'> | undefined): boolean =>
  run !== undefined && (isAtWork(run) || run.state === 'waiting');

/** The workflow actions that bring a ticket in `status` in line with its run; none when it already is. */
export function ticketSteps(run: AgentRunRow, status: Status): TicketStep[] {
  const starts: TicketStep = { action: 'agent_starts', note: { attempt: run.attempt } };
  if (isAtWork(run)) {
    if (status === 'ready') return [starts];
    if (status === 'needs_human') return [{ action: 'agent_answered', note: { attempt: run.attempt } }];
    return [];
  }
  const s = stuck(run);
  if (status === 'ready' && run.state === 'waiting' && s) return [starts, s];
  if (status !== 'in_progress') return [];
  if (s) return [s];
  if (run.state === 'done' && run.pr_number !== null) {
    const updated = run.kind === 'changes' ? { updatedPr: true } : {};
    return [{ action: 'pr_opened', note: { attempt: run.attempt, pr: run.pr_number, ...updated } }];
  }
  return [];
}
