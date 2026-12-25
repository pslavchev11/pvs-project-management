/**
 * After worca says a run is done: its PR, or for requested changes the push that updates the PR. The answer goes in
 * the run row; without one a person is needed, and the work stays safe on its branch.
 */
import type { RunProblem } from '../../shared/agents';
import type { Ticket } from '../../shared/api';
import type { PullInfo } from '../github/pulls';
import { type WorcaClient, WorcaRefused, WorcaUnreachable } from '../worca/client';
import type { PrAuto } from '../worca/contract';
import { type PullRequests, prPatch } from './pull-requests';
import type { AgentRunPatch, AgentRunRow } from './repo';

type Outcome = PrAuto['prAuto']['outcome'];

export interface FinishTimings {
  pollMs: number;
  /** worca opens the PR after `done`, and says when it has given up. */
  prMs: number;
  /** A same-branch run lands on its source branch a second or two after `done`. */
  mergeBackMs: number;
  /** GitHub shows a pushed commit on the PR a moment after the push. */
  headMs: number;
}
export const FINISH_TIMINGS: FinishTimings = { pollMs: 1500, prMs: 90_000, mergeBackMs: 30_000, headMs: 15_000 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** `…/pull/12` in the outcome's links or its text ("the run already has one (https://…)"). */
export function prUrlOf(outcome: Outcome): { url: string; number: number } | null {
  for (const text of [...(outcome?.urls ?? []), outcome?.reason ?? '']) {
    const m = /https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/(\d+)/.exec(text);
    if (m) return { url: m[0], number: Number(m[1]) };
  }
  return null;
}

/** The row's ending, or null when nobody could be asked: the reconciler tries again later. */
export type Finished = AgentRunPatch | null;

export function createFinisher(deps: {
  client: Pick<WorcaClient, 'prAuto' | 'mergedBack' | 'push'>;
  pulls: Pick<PullRequests, 'find'>;
  projectKey: (pipelineId: string) => Promise<string | null>;
  timings: FinishTimings;
}) {
  const { client, pulls, timings } = deps;

  const stuck = (problem: RunProblem, error: string | null): AgentRunPatch => ({ problem, error_text: error });

  const poll = async <T>(limitMs: number, read: () => Promise<T | null>): Promise<T | null> => {
    const deadline = Date.now() + limitMs;
    for (;;) {
      const value = await read();
      if (value !== null) return value;
      if (Date.now() + timings.pollMs > deadline) return null;
      await sleep(timings.pollMs);
    }
  };

  async function newPr(run: AgentRunRow, ticket: Ticket, pipelineId: string): Promise<Finished> {
    let outcome: Outcome = null;
    let offline = false;
    try {
      const record = await poll(timings.prMs, async () => {
        const r = await client.prAuto(pipelineId);
        // No record at all: worca does not plan to open one.
        if (r === null) return { outcome: null };
        return r.outcome?.final || prUrlOf(r.outcome) ? { outcome: r.outcome ?? null } : null;
      });
      outcome = record?.outcome ?? null;
    } catch (e) {
      if (!(e instanceof WorcaUnreachable)) throw e;
      offline = true;
    }
    const named = prUrlOf(outcome);
    let pull: PullInfo | null = null;
    let githubError: string | null = null;
    try {
      if (named) pull = await pulls.find(ticket, { number: named.number });
      else if (run.feature_branch) pull = await pulls.find(ticket, { branch: run.feature_branch });
    } catch (e) {
      githubError = messageOf(e);
    }
    if (pull) return { ...prPatch(run, pull), pr_head_sha: pull.head.sha };
    // worca opened it, GitHub just cannot be read now: the ticket still belongs in review.
    if (named) return { pr_number: named.number, pr_url: named.url, pr_state: 'open' };
    if (offline) return null;
    return stuck('PR_NOT_OPENED', outcome?.reason ?? githubError);
  }

  async function updatePr(run: AgentRunRow, ticket: Ticket, pipelineId: string): Promise<Finished> {
    try {
      const key = await deps.projectKey(pipelineId);
      if (key) {
        // If it never lands, the push below says why.
        await poll(timings.mergeBackMs, async () => ((await client.mergedBack(key, pipelineId)) ? true : null));
      }
      await client.push(run.project_dir, pipelineId);
    } catch (e) {
      if (e instanceof WorcaUnreachable) return null;
      if (!(e instanceof WorcaRefused)) throw e;
      return stuck(e.status === 409 ? 'PR_BRANCH_MOVED' : 'PUSH_FAILED', e.message);
    }
    let last: PullInfo | null = null;
    let updated: PullInfo | null = null;
    try {
      updated = await poll(timings.headMs, async () => {
        last = await pulls.find(ticket, { number: run.pr_number as number });
        return last && last.head.sha !== run.base_sha ? last : null;
      });
    } catch {
      // Pushed, but GitHub cannot confirm it now. Asking worca to push again later is harmless.
      return null;
    }
    if (updated) return { ...prPatch(run, updated), pr_head_sha: updated.head.sha };
    return { ...(last ? prPatch(run, last) : {}), ...stuck('PR_NOT_UPDATED', null) };
  }

  return async (run: AgentRunRow, ticket: Ticket): Promise<Finished> => {
    if (!run.pipeline_id) return stuck('PR_NOT_OPENED', null);
    return run.kind === 'changes' && run.pr_number !== null
      ? updatePr(run, ticket, run.pipeline_id)
      : newPr(run, ticket, run.pipeline_id);
  };
}
