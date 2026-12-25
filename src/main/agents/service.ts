/**
 * The agent bridge: runs worca for agent-route tickets and moves the tickets to match. One row in agent_runs per
 * attempt, at most one unfinished per ticket (the database enforces it).
 *
 * Rules that keep a ticket from running twice:
 * - the row is committed as `starting` before worca is asked, and that request is never sent a second time;
 * - an unanswered start stays `starting` until the reconciler finds the run by its tag, or gives up;
 * - a run is known by its pipeline id; the live run id changes on every resume and is learnt from the frames.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  ANSWERABLE_KINDS,
  FINISHABLE_PROBLEMS,
  isActiveState,
  PAUSE_DRAIN,
  type RunProblem,
  TAG_KEY,
  ticketTag,
} from '../../shared/agents';
import type { AgentQuestion, AgentRun, Ticket } from '../../shared/api';
import { PpmFailure } from '../../shared/result';
import { type Actor, localHuman } from '../../shared/workflow/machine';
import type { Status } from '../../shared/workflow/statuses';
import type { GitHubClient } from '../github/client';
import type { Logger } from '../log';
import { createTicketsRepo, type SystemRow } from '../tickets/repo';
import type { TicketService } from '../tickets/service';
import { type StartRunBody, type WorcaClient, WorcaRefused, WorcaUnreachable } from '../worca/client';
import type { Frame, ListedRun, LiveRun, WorcaQuestion } from '../worca/contract';
import { WorcaUnavailable } from '../worca/supervisor';
import { createFinisher, FINISH_TIMINGS, type FinishTimings } from './finish';
import { mapSignal, pendingQuestion, type RunSignal, type TicketStep, ticketSteps } from './mapping';
import { createPrWatcher } from './pr-watcher';
import { buildPrompt } from './prompt';
import { createPullRequests, prPatch, prStateOf, ticketPr } from './pull-requests';
import { createReconciler } from './reconciler';
import type { AgentRunPatch, AgentRunRow, AgentRunsRepo } from './repo';
import { createScheduler } from './scheduler';

export const AGENT_ACTOR: Actor = { kind: 'agent', id: 'worca' };
const WORKFLOW = 'wf_default';

export interface AgentServiceDeps {
  db: DatabaseSync;
  repo: AgentRunsRepo;
  tickets: TicketService;
  client: WorcaClient;
  /** The running worca server, started if there is none. Throws WorcaUnavailable. */
  ensureWorca: () => Promise<unknown>;
  /** Connect the socket now rather than at its next try. */
  connect: () => void;
  listRuns: () => Promise<ListedRun[]>;
  runUrl: (pipelineId: string) => Promise<string | null>;
  withClient: <T>(fn: (octokit: GitHubClient) => Promise<T>) => Promise<T>;
  /** The top of the git work tree `dir` is in; null when it is not in one (or is gone). */
  workTreeRoot: (dir: string) => Promise<string | null>;
  samePath: (a: string, b: string) => boolean;
  /** The repo's default branch: what a new run starts from, whatever the clone has checked out. */
  defaultBranch: (system: SystemRow) => Promise<string>;
  settings: { maxConcurrent: () => number; mock: () => boolean; deleteBranch: () => boolean };
  openExternal: (url: string) => boolean;
  /** Main pushes `agents.changed` from here. */
  onChanged: (ticketId: string) => void;
  /** The agent moved a ticket to where a person is needed. */
  onAttention?: (ticket: Ticket) => void;
  log: Logger;
  newId?: () => string;
  timings?: Partial<FinishTimings> & {
    reconcileMs?: number;
    watchMs?: number;
    confirmMs?: number;
    drainMs?: number;
    /** After an unanswered start: when to look for the run. */
    lookForMs?: number;
    readiness?: { retries: number; delayMs: number };
  };
}

export type AgentService = ReturnType<typeof createAgentService>;

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The start or the resume did not happen; `problem` says why. */
class NotStarted extends Error {
  readonly problem: RunProblem;
  constructor(problem: RunProblem, message: string) {
    super(message);
    this.problem = problem;
  }
}

const toQuestion = (q: WorcaQuestion): AgentQuestion => {
  const questions = (q.questions ?? []).map((x) => ({
    id: x.id,
    question: x.question,
    options: x.options ?? [],
    // A question with nothing to choose from can only be answered in words.
    allowFreeText: x.allowFreeText === true || (x.options ?? []).length === 0,
    recommended: x.recommended ?? null,
  }));
  return { id: q.id, kind: q.kind, answerable: ANSWERABLE_KINDS.includes(q.kind) && questions.length > 0, questions };
};

export function createAgentService(deps: AgentServiceDeps) {
  const { repo, tickets, client, log, settings } = deps;
  const systems = createTicketsRepo(deps.db);
  const me = localHuman();
  const newId = deps.newId ?? randomUUID;
  const timings = {
    ...FINISH_TIMINGS,
    lookForMs: 5000,
    reconcileMs: 300_000,
    confirmMs: 120_000,
    drainMs: 60_000,
    ...deps.timings,
  };

  let bootId: string | null = null;
  let onlineSince: number | null = null;
  /** Live run id → pipeline id, for the connected server. Null until the run's first state frame. */
  const live = new Map<string, string | null>();
  /** Runs that have ended: a late frame must not wake them. */
  const over = new Set<string>();
  const launching = new Set<string>();
  const finishing = new Set<string>();
  const stopping = new Set<string>();
  /** The answers just sent from PPM, for the ticket's history, by run row. */
  const answered = new Map<string, { question: string; answer: string }[]>();

  const systemOf = (ticket: Ticket): SystemRow | null =>
    ticket.systemId ? (systems.getSystem(ticket.systemId) ?? null) : null;
  const ticketOf = (id: string): Ticket => tickets.get(id, me).ticket;
  const isLive = (pipelineId: string): boolean => [...live.values()].includes(pipelineId);

  // --- one place changes a run; the ticket follows ------------------------------------------------------------------

  function change(runId: string, patch: AgentRunPatch): AgentRunRow {
    const before = repo.get(runId);
    const { row, changed } = repo.update(runId, patch);
    if (changed) {
      if (before?.state !== row.state) {
        log.info(`run ${row.tag} #${row.attempt}: ${before?.state} → ${row.state}`, {
          ...(row.problem ? { problem: row.problem } : {}),
          ...(row.pause_reason ? { pause: row.pause_reason } : {}),
        });
      }
      deps.onChanged(row.ticket_id);
    }
    return row;
  }

  function take(ticketId: string, step: TicketStep, run: AgentRunRow): boolean {
    const answers = step.action === 'agent_answered' ? answered.get(run.id) : undefined;
    // An answer is a person's step. Not given in PPM, it was given in worca, by the same person.
    const byPerson = step.action === 'agent_answered';
    const note = byPerson ? { ...step.note, ...(answers ? { answers } : { via: 'worca' }) } : step.note;
    try {
      const r = tickets.transition({ id: ticketId, action: step.action, note }, byPerson ? me : AGENT_ACTOR);
      const to: Status = r.ticket.status;
      if (to === 'needs_human' || to === 'in_review') deps.onAttention?.(r.ticket);
      return true;
    } catch (e) {
      if (!(e instanceof PpmFailure)) throw e;
      log.warn(`${step.action} was refused for ${run.tag}`, { message: e.message });
      return false;
    }
  }

  /** Bring the ticket in line with its run. Repeating it does nothing. */
  function syncTicket(run: AgentRunRow): void {
    for (const step of ticketSteps(run, ticketOf(run.ticket_id).status)) {
      if (!take(run.ticket_id, step, run)) return;
    }
  }

  function settle(run: AgentRunRow): AgentRunRow {
    // Withdrawn while it was starting, and now worca has named it.
    if (run.stop_pending === 1 && isActiveState(run.state) && !isUnnamed(run)) return withdraw(run);
    syncTicket(run);
    scheduler.tick();
    return run;
  }

  function signal(run: AgentRunRow, s: RunSignal): AgentRunRow {
    const { patch, finish } = mapSignal(run, s, { bootId, now: new Date().toISOString() });
    const row = settle(change(run.id, patch));
    if (finish && isActiveState(row.state)) finishLater(row.id);
    return row;
  }

  // --- giving a run up ------------------------------------------------------------------------------------------------

  /** Still starting: worca may have it, but PPM has no id to stop it by. */
  const isUnnamed = (run: AgentRunRow): boolean => run.state === 'starting' && run.live_run_id === null;

  /** The ticket does not want this run any more. It ends here at once, and in worca as soon as worca can be told. */
  function withdraw(run: AgentRunRow): AgentRunRow {
    if (isUnnamed(run)) return change(run.id, { stop_pending: 1 });
    const known = run.pipeline_id !== null || run.live_run_id !== null;
    const row = settle(
      change(run.id, {
        state: 'stopped',
        ended_at: new Date().toISOString(),
        problem: null,
        error_text: null,
        pending_question_json: null,
        stop_pending: known ? 1 : 0,
        // Without a pipeline id, this is the only handle on it.
        ...(run.pipeline_id ? { live_run_id: null } : {}),
      }),
    );
    if (known) void sendStop(row);
    return row;
  }

  /** Tell worca. When it cannot be told, or refuses, the row stays marked and the reconciler looks again. */
  async function sendStop(run: AgentRunRow): Promise<void> {
    if (stopping.has(run.id)) return;
    stopping.add(run.id);
    try {
      if (run.pipeline_id) await client.stop(run.pipeline_id);
      else if (run.live_run_id) await client.stopLive(run.live_run_id);
      else return;
      change(run.id, { stop_pending: 0, live_run_id: null });
    } catch (e) {
      log.warn(`could not stop ${run.tag} yet: ${messageOf(e)}`);
    } finally {
      stopping.delete(run.id);
    }
  }

  // --- after worca is done: the PR ------------------------------------------------------------------------------------

  const pulls = createPullRequests({
    repo,
    tickets,
    systemOf,
    withClient: deps.withClient,
    change,
    deleteBranch: settings.deleteBranch,
    me,
    log,
    ...(timings.readiness ? { readiness: timings.readiness } : {}),
  });
  const finisher = createFinisher({
    client,
    pulls,
    projectKey: async (pipelineId) => (await deps.listRuns()).find((l) => l.id === pipelineId)?.projectKey ?? null,
    timings,
  });

  const finishLater = (runId: string): void => {
    finishRun(runId).catch((e: unknown) => log.error('finishing a run failed', e));
  };

  async function finishRun(runId: string, again = false): Promise<void> {
    if (finishing.has(runId)) return;
    finishing.add(runId);
    let row: AgentRunRow | null = null;
    try {
      const run = repo.get(runId);
      if (!run) return;
      let result: AgentRunPatch | null;
      try {
        result = await finisher(run, ticketOf(run.ticket_id), again);
      } catch (e) {
        log.warn(`could not finish ${run.tag}`, e);
        result = { problem: run.kind === 'changes' ? 'PUSH_FAILED' : 'PR_NOT_OPENED', error_text: messageOf(e) };
      }
      // Nobody could be asked (worca is offline): the next reconcile comes back to it.
      if (result === null) return;
      const at = new Date().toISOString();
      row = change(runId, {
        problem: null,
        error_text: null,
        ...result,
        state: 'done',
        step: null,
        live_run_id: null,
        ended_at: run.ended_at ?? at,
      });
    } finally {
      finishing.delete(runId);
    }
    // Only now, with the guard gone: moving the ticket shows Retry, and a quick click on it finishes the run again.
    settle(row);
    if (row.pr_number !== null) {
      await pulls.refresh(row.ticket_id).catch((e: unknown) => log.debug(`PR refresh: ${messageOf(e)}`));
    }
  }

  // --- starting -------------------------------------------------------------------------------------------------------

  /** The clone, if worca can run there. worca would create a missing folder and work in the empty one. */
  async function checkProject(ticket: Ticket): Promise<string> {
    const dir = systemOf(ticket)?.local_path ?? null;
    const root = dir ? await deps.workTreeRoot(dir) : null;
    if (!dir || !root || !deps.samePath(root, dir)) {
      throw new NotStarted('PROJECT_DIR_INVALID', dir ? `${dir} is not the top of a git repo` : 'no local clone');
    }
    return dir;
  }

  /** Put the ticket's run in the queue: the paused one if there is one, else a new attempt. */
  function enqueue(ticket: Ticket, projectDir: string): AgentRunRow {
    const active = repo.active(ticket.id);
    if (active && active.state !== 'paused' && active.state !== 'interrupted') {
      // Already queued or going: a second click changes nothing. One that was being withdrawn is wanted again.
      const wanted = isUnnamed(active) ? change(active.id, { stop_pending: 0 }) : active;
      syncTicket(wanted);
      return wanted;
    }
    if (active) {
      return change(active.id, { state: 'queued', problem: null, error_text: null, project_dir: projectDir });
    }
    // While its PR is open, every further run works on that PR.
    const prRow = repo.withPr(ticket.id);
    const pr = prRow?.pr_state === 'open' ? ticketPr(repo, ticket.id) : null;
    const row = repo.insert({
      id: newId(),
      ticket_id: ticket.id,
      kind: pr ? 'changes' : 'new',
      state: 'queued',
      tag: ticketTag(ticket.key),
      project_dir: projectDir,
      title: `[${ticket.key}] ${ticket.title}`,
      mock: settings.mock() ? 1 : 0,
      ...(pr && prRow
        ? {
            pr_number: pr.number,
            pr_url: pr.url,
            pr_state: 'open',
            pr_json: prRow.pr_json,
            source_branch: pr.headBranch || null,
          }
        : {}),
    });
    deps.onChanged(ticket.id);
    return row;
  }

  /** A start that failed: the ticket stays in Ready and the card says why. A paused run stays resumable. */
  function notStarted(run: AgentRunRow, problem: RunProblem, message: string, resumable: boolean): void {
    if (repo.get(run.id)?.stop_pending === 1) {
      // Nobody wants it any more, so there is no failure to show. A resumed run is still there to be stopped.
      const at = new Date().toISOString();
      const row = change(run.id, { state: 'stopped', ended_at: at, stop_pending: run.pipeline_id ? 1 : 0 });
      settle(row);
      if (row.stop_pending === 1) void sendStop(row);
      return;
    }
    settle(
      change(run.id, {
        state: resumable ? 'paused' : 'error',
        problem,
        error_text: message,
        live_run_id: null,
        ...(resumable ? {} : { ended_at: new Date().toISOString() }),
      }),
    );
  }

  /** For requested changes: the PR as it is now, since the run builds on its head. */
  async function readPr(run: AgentRunRow, ticket: Ticket): Promise<AgentRunRow> {
    const pull = await pulls.find(ticket, { number: run.pr_number as number });
    if (!pull) throw new NotStarted('PR_NOT_OPEN', `pull request #${run.pr_number} was not found`);
    const row = change(run.id, { ...prPatch(run, pull), base_sha: pull.head.sha, source_branch: pull.head.ref });
    if (prStateOf(pull) !== 'open') {
      throw new NotStarted('PR_NOT_OPEN', `pull request #${pull.number} is ${prStateOf(pull)} on GitHub`);
    }
    return row;
  }

  function startBody(run: AgentRunRow, ticket: Ticket, base: string | null): StartRunBody {
    const pr = run.kind === 'changes' ? ticketPr(repo, ticket.id) : null;
    const body: StartRunBody = {
      projectDir: run.project_dir,
      promptMarkdown: buildPrompt({ ticket, events: tickets.events(ticket.id), pr }),
      title: run.title,
      workflowId: WORKFLOW,
      humanInLoop: ticket.agentAskQuestions,
      tags: [run.tag],
      pr: { open: ticket.agentPrMode },
      syncBeforeStart: true,
      mock: run.mock === 1,
    };
    // On the PR's own branch: worca takes in commits pushed on GitHub first, and refuses a diverged branch.
    if (run.kind === 'changes' && run.source_branch) {
      return { ...body, sourceBranch: run.source_branch, sameAsSource: true, pr: { open: 'none' } };
    }
    // Without a branch worca takes the one checked out in the clone, which may be somebody's unfinished work.
    return { ...body, ...(base ? { sourceBranch: base } : {}), syncPolicy: 'origin' };
  }

  function launch(queued: AgentRunRow): void {
    launching.add(queued.id);
    const run = change(queued.id, { state: 'starting', live_run_id: null });
    void startRun(run)
      .catch((e: unknown) => {
        // Not expected: startRun handles its own failures.
        log.error(`starting ${run.tag} failed`, e);
        notStarted(run, 'START_REFUSED', messageOf(e), run.pipeline_id !== null);
      })
      .finally(() => launching.delete(run.id));
  }

  /**
   * The last look before worca is asked: the ticket may have waited in the queue for hours, and starting worca takes a
   * while. Throws the workflow's refusal (an unhealthy system, …); false when the run was withdrawn meanwhile.
   */
  function stillWanted(run: AgentRunRow): boolean {
    if (repo.get(run.id)?.stop_pending === 1) {
      notStarted(run, 'START_REFUSED', '', run.pipeline_id !== null);
      return false;
    }
    tickets.checkRequest({ id: run.ticket_id }, 'agent_starts', me);
    return true;
  }

  async function startRun(first: AgentRunRow): Promise<void> {
    const resumes = first.pipeline_id;
    let run = first;
    try {
      const ticket = ticketOf(run.ticket_id);
      const dir = await checkProject(ticket);
      await deps.ensureWorca();
      deps.connect();
      if (resumes) {
        // worca resumes the runs its own stop paused. Resuming those again would make two.
        const already = [...live].find(([, pipeline]) => pipeline === resumes)?.[0];
        if (already) {
          signal(run, { type: 'live', runId: already, pipelineId: resumes, question: pendingQuestion(run) });
          return;
        }
        if (!stillWanted(run)) return;
        const r = await client.resume(resumes, run.mock === 1);
        live.set(r.runId, r.pipelineId);
        accepted(run.id, r.runId, r.pipelineId);
        return;
      }
      if (run.kind === 'changes') run = await readPr(run, ticket);
      const system = systemOf(ticket);
      const base = run.kind === 'new' && system ? await deps.defaultBranch(system) : null;
      if (!stillWanted(run)) return;
      const { runId } = await client.startRun(startBody({ ...run, project_dir: dir }, ticket, base));
      if (!over.has(runId) && !live.has(runId)) live.set(runId, null);
      accepted(run.id, runId, null);
    } catch (e) {
      const now = repo.get(run.id);
      // The run's own frames were quicker than this answer, or someone stopped it meanwhile.
      if (now?.state !== 'starting' || now.live_run_id !== null) return;
      if (e instanceof NotStarted) return notStarted(run, e.problem, e.message, resumes !== null);
      if (e instanceof WorcaUnavailable) {
        return notStarted(run, 'WORCA_UNAVAILABLE', e.message, resumes !== null);
      }
      if (e instanceof WorcaRefused) {
        log.warn(`worca refused to start ${run.tag}`, { status: e.status, code: e.code, message: e.message });
        const diverged = run.kind === 'changes' && e.code === 'sync-diverged';
        // 4xx on a resume means this run cannot go on; a limit (403) or a server that is stopping (503) passes.
        const resumable = resumes !== null && (e.status === 403 || e.status >= 500);
        return notStarted(run, diverged ? 'PR_BRANCH_MOVED' : 'START_REFUSED', e.message, resumable);
      }
      if (e instanceof WorcaUnreachable && !e.sent) {
        return notStarted(run, 'WORCA_UNAVAILABLE', e.message, resumes !== null);
      }
      if (e instanceof PpmFailure) return notStarted(run, 'START_REFUSED', e.message, resumes !== null);
      // No answer, or one PPM cannot read: worca may be running it. Look for it; never ask twice.
      log.warn(`no answer to the start of ${run.tag}; looking for the run`, { message: messageOf(e) });
      reconcileIn(timings.lookForMs);
      reconcileIn(timings.confirmMs + 1000);
    }
  }

  function accepted(id: string, runId: string, pipelineId: string | null): void {
    const run = repo.get(id);
    if (!run) return;
    // Stopped or taken off the agent while the request was out: do not leave it running unseen.
    if (!isActiveState(run.state)) {
      log.warn(`${run.tag} was cancelled while it was starting; stopping it`);
      client.stopLive(runId).catch((e: unknown) => log.warn(`stop failed: ${messageOf(e)}`));
      return;
    }
    if (run.live_run_id !== runId && !over.has(runId)) signal(run, { type: 'accepted', runId, pipelineId });
    else settle(run);
  }

  const scheduler = createScheduler({ repo, max: settings.maxConcurrent, launch });

  /** Retry and Request changes send the ticket back to the agent without another click. */
  async function startAgain(ticketId: string, action: string): Promise<void> {
    const ticket = ticketOf(ticketId);
    const last = repo.latest(ticketId);
    if (action === 'retry' && last?.state === 'done' && last.problem && FINISHABLE_PROBLEMS.includes(last.problem)) {
      // The work is done and on its branch; only the PR (or the push) is missing.
      const row = change(last.id, { problem: null, error_text: null });
      const starts: TicketStep = { action: 'agent_starts', note: { attempt: row.attempt } };
      if (!take(ticketId, starts, row)) return;
      try {
        await deps.ensureWorca();
        deps.connect();
      } catch (e) {
        // Nothing else would bring worca back for a finished run: say so, and leave Retry where it was.
        settle(change(row.id, { problem: last.problem, error_text: messageOf(e) }));
        return;
      }
      await finishRun(row.id, true);
      return;
    }
    let problem: RunProblem = 'START_REFUSED';
    let message: string;
    try {
      tickets.checkRequest({ id: ticketId }, 'agent_starts', me);
      const dir = await checkProject(ticket);
      const now = tickets.checkRequest({ id: ticketId }, 'agent_starts', me);
      enqueue(now, dir);
      scheduler.tick();
      return;
    } catch (e) {
      if (e instanceof NotStarted) problem = e.problem;
      message = messageOf(e);
    }
    if (ticketOf(ticketId).status !== 'ready') return;
    const active = repo.active(ticketId);
    if (active) notStarted(active, problem, message, active.pipeline_id !== null);
    else notStarted(enqueue(ticket, systemOf(ticket)?.local_path ?? ''), problem, message, false);
  }

  /** The ticket left the agent's hands: a queued run is withdrawn, a paused one ended. */
  function letGo(ticket: Ticket): void {
    const run = repo.active(ticket.id);
    if (!run) return;
    const at = new Date().toISOString();
    if (ticket.route === 'agent' && ticket.status === 'backlog') {
      if (run.state === 'queued') {
        settle(change(run.id, run.pipeline_id ? { state: 'paused' } : { state: 'stopped', ended_at: at }));
      } else if (run.state !== 'paused' && run.state !== 'interrupted') withdraw(run);
      return;
    }
    const gone = ticket.route !== 'agent' || ['submitted', 'needs_info', 'rejected', 'done'].includes(ticket.status);
    if (gone) withdraw(run);
  }

  // --- worca's frames ---------------------------------------------------------------------------------------------------

  const ours = (tags: readonly string[] | null | undefined): string | undefined =>
    tags?.map((t) => t.toLowerCase()).find((t) => t.startsWith(`${TAG_KEY}:`));

  /** A run worca has started for a row that never got its answer. */
  const unanswered = (tag: string | undefined): AgentRunRow | undefined =>
    tag === undefined
      ? undefined
      : repo
          .allActive()
          .find((r) => r.state === 'starting' && !r.live_run_id && !r.pipeline_id && r.tag.toLowerCase() === tag);

  function onHello(frame: Extract<Frame, { type: 'hello' }>): void {
    if (frame.bootId !== bootId) {
      over.clear();
      onlineSince = Date.now();
      // By then worca has resumed what its last stop paused, or it never will.
      reconcileIn(timings.drainMs + 1000);
    }
    onlineSince ??= Date.now();
    bootId = frame.bootId;
    live.clear();
    for (const r of frame.runs) {
      // Finished runs stay in the server's memory for a while.
      if (r.status === 'done' || r.status === 'stopped' || r.status === 'error' || r.status === 'paused') continue;
      live.set(r.runId, r.pipelineId);
      onLiveRun(r);
    }
    void reconciler.run();
  }

  function onLiveRun(r: LiveRun): void {
    const run = (r.pipelineId ? repo.byPipeline(r.pipelineId) : undefined) ?? repo.byLiveRun(r.runId);
    const target = run ?? unanswered(ours(r.tags));
    if (!target) return;
    if (r.pipelineId) {
      signal(target, { type: 'live', runId: r.runId, pipelineId: r.pipelineId, question: r.pendingQuestion ?? null });
    } else signal(target, { type: 'accepted', runId: r.runId, pipelineId: null });
  }

  function onFrame(frame: Frame): void {
    if (frame.type === 'hello') {
      onHello(frame);
      return;
    }
    if (over.has(frame.runId)) return;
    if (frame.type === 'run-created') {
      live.set(frame.runId, live.get(frame.runId) ?? null);
      const run = unanswered(ours(frame.tags));
      if (run) signal(run, { type: 'accepted', runId: frame.runId, pipelineId: null });
      return;
    }
    if (frame.type === 'title') return;
    if (frame.type === 'state' && frame.id) live.set(frame.runId, frame.id);
    if (frame.type === 'done') over.add(frame.runId);
    const pipeline = live.get(frame.runId) ?? null;
    if (frame.type === 'done') live.delete(frame.runId);
    // Everything that is not one of our runs ends here: other people's work goes through the same server.
    const run = repo.byLiveRun(frame.runId) ?? (pipeline ? repo.byPipeline(pipeline) : undefined);
    if (run?.stop_pending === 1 && !run.pipeline_id && frame.type === 'state' && frame.id) {
      change(run.id, { pipeline_id: frame.id });
    }
    if (run) signal(repo.get(run.id) as AgentRunRow, frame);
  }

  function onSocketClosed(): void {
    onlineSince = null;
    live.clear();
  }

  // --- reconcile, watch -------------------------------------------------------------------------------------------------

  const reconciler = createReconciler({
    repo,
    listRuns: deps.listRuns,
    isLive,
    isLiveRun: (id) => live.has(id),
    isLaunching: (id) => launching.has(id),
    onlineSince: () => onlineSince,
    onListed: (run, l) => void signal(run, { type: 'listed', run: l }),
    onNotConfirmed: (run) =>
      notStarted(run, 'START_NOT_CONFIRMED', 'worca did not confirm the start', run.pipeline_id !== null),
    onAbandonedDrain: (run) => {
      if (ticketOf(run.ticket_id).status !== 'in_progress') return;
      const note = { reason: 'PAUSED', attempt: run.attempt, detail: run.pause_detail ?? PAUSE_DRAIN };
      take(run.ticket_id, { action: 'stuck_ask_human', note }, run);
    },
    onStillGoing: (run, pipelineId) => void sendStop(change(run.id, { pipeline_id: pipelineId })),
    onStopped: (run) => void change(run.id, { stop_pending: 0, live_run_id: null }),
    settle: (run) => {
      if (finishing.has(run.id)) return;
      if (run.state === 'done' && run.problem === null && run.pr_number === null) finishLater(run.id);
      else if (run.state === 'done' && run.kind === 'changes' && run.problem === null && run.pr_head_sha === null) {
        finishLater(run.id);
      } else settle(run);
    },
    log,
    confirmMs: timings.confirmMs,
    drainMs: timings.drainMs,
  });
  const reconcileIn = (ms: number) => void setTimeout(() => void reconciler.run(), ms).unref();
  const watcher = createPrWatcher({
    poll: pulls.poll,
    ...(timings.watchMs !== undefined ? { everyMs: timings.watchMs } : {}),
  });
  let timer: NodeJS.Timeout | null = null;

  // --- what the renderer sees ----------------------------------------------------------------------------------------------

  const view = (row: AgentRunRow, queue = repo.queued()): AgentRun => {
    const q = pendingQuestion(row);
    const at = queue.findIndex((r) => r.id === row.id);
    return {
      id: row.id,
      ticketId: row.ticket_id,
      attempt: row.attempt,
      kind: row.kind,
      state: row.state,
      queuePosition: at === -1 ? null : at + 1,
      step: row.step,
      pauseReason: row.pause_reason,
      pauseDetail: row.pause_detail,
      limitResetAt: row.limit_reset_at,
      question: q && row.state === 'waiting' ? toQuestion(q) : null,
      problem: row.problem,
      errorText: row.error_text,
      costUsd: row.cost_usd,
      activeMs: row.active_ms,
      branch: row.kind === 'changes' ? row.source_branch : row.feature_branch,
      prNumber: row.pr_number,
      prUrl: row.pr_url,
      prState: row.pr_state,
      mock: row.mock === 1,
      hasPipeline: row.pipeline_id !== null,
      requestedAt: row.requested_at,
      startedAt: row.started_at,
      endedAt: row.ended_at,
    };
  };

  const refusal = (code: string, message: string) =>
    new PpmFailure('REFUSED', message, { code, reason: null, message });
  /** An error from worca, for the person who clicked. */
  const external = (e: unknown): PpmFailure =>
    e instanceof PpmFailure
      ? e
      : e instanceof WorcaUnavailable || (e instanceof WorcaUnreachable && !e.sent)
        ? new PpmFailure('AGENT_NOT_CONFIGURED', messageOf(e))
        : new PpmFailure('EXTERNAL', messageOf(e));

  return {
    onFrame,
    onSocketClosed,
    reconcile: () => reconciler.run(),
    watchPrs: () => watcher.check(),
    /** The limit was raised, or a card moved in Ready. */
    tick: () => scheduler.tick(),
    /** Whether anything still depends on worca running. */
    hasWork: () =>
      repo.stopPending().length > 0 ||
      repo.allActive().some((r) => r.state !== 'paused' || r.pause_reason === PAUSE_DRAIN),
    refreshPr: pulls.refresh,
    reopenPr: pulls.reopen,
    merge: pulls.merge,

    start(): void {
      timer ??= setInterval(() => void reconciler.run(), timings.reconcileMs);
      watcher.start();
      void reconciler.run();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = null;
      watcher.stop();
    },

    /** Call for every committed ticket change (tickets/service.ts onChanged). */
    onTicketChanged(change: { ticketId: string; action: string }): void {
      const ticket = ticketOf(change.ticketId);
      if ((change.action === 'retry' || change.action === 'request_changes') && ticket.route === 'agent') {
        void startAgain(ticket.id, change.action).catch((e: unknown) => log.error('could not start again', e));
        return;
      }
      if (change.action === 'reordered') {
        // The queue follows the column, so the numbers on the cards may have changed.
        if (repo.active(ticket.id)?.state === 'queued') deps.onChanged(ticket.id);
        return;
      }
      letGo(ticket);
    },

    async requestStart(req: { id: string; expectedVersion: number }, actor: Actor): Promise<Ticket> {
      const ticket = tickets.checkRequest(req, 'agent_starts', actor);
      let dir: string;
      try {
        dir = await checkProject(ticket);
      } catch (e) {
        if (e instanceof NotStarted) throw refusal(e.problem, e.message);
        throw e;
      }
      // Anything may have happened while git was asked: check again, and queue in the same breath.
      enqueue(tickets.checkRequest(req, 'agent_starts', actor), dir);
      scheduler.tick();
      return ticketOf(ticket.id);
    },

    async answer(req: { ticketId: string; questionId: string; answers: { id: string; choice: string }[] }) {
      const run = repo.active(req.ticketId);
      const question = run ? pendingQuestion(run) : null;
      if (!run?.live_run_id || run.state !== 'waiting' || question?.id !== req.questionId) {
        throw refusal('STALE', 'that question is no longer open');
      }
      const texts = new Map((question.questions ?? []).map((q) => [q.id, q.question]));
      if (req.answers.length !== texts.size || !req.answers.every((a) => texts.has(a.id))) {
        throw new PpmFailure('VALIDATION', 'every question needs one answer');
      }
      answered.set(
        run.id,
        req.answers.map((a) => ({ question: texts.get(a.id) as string, answer: a.choice })),
      );
      try {
        await client.answer(run.live_run_id, question.id, req.answers);
        const now = repo.get(run.id) as AgentRunRow;
        return view(
          signal(now, { type: 'question-resolved', runId: run.live_run_id, id: question.id, reason: 'answered' }),
        );
      } catch (e) {
        if (!(e instanceof WorcaRefused)) throw external(e);
        // Someone answered in worca, or the run ended: read it again rather than insist.
        void reconciler.run();
        deps.connect();
        throw refusal(e.code ?? 'STALE', e.message);
      } finally {
        answered.delete(run.id);
      }
    },

    async stopRun(ticketId: string): Promise<AgentRun> {
      const run = repo.active(ticketId);
      if (!run) throw refusal('NOT_RUNNING', 'the agent is not running');
      const at = new Date().toISOString();
      if (run.state === 'queued') {
        return view(settle(change(run.id, run.pipeline_id ? { state: 'paused' } : { state: 'stopped', ended_at: at })));
      }
      // Dead in worca already, and worca only stops runs that are live or paused. The reconciler makes sure of it.
      if (run.state === 'interrupted') return view(withdraw(run));
      if (!run.pipeline_id && !run.live_run_id) throw refusal('STARTING', 'the run is still starting');
      try {
        await deps.ensureWorca();
        if (run.pipeline_id) await client.stop(run.pipeline_id);
        else await client.stopLive(run.live_run_id as string);
      } catch (e) {
        void reconciler.run();
        throw external(e);
      }
      const now = repo.get(run.id) as AgentRunRow;
      const done = { status: 'stopped', reason: null, detail: null, limitResetAt: null };
      return view(signal(now, { type: 'done', runId: run.live_run_id ?? '', ...done }));
    },

    async openInWorca(ticketId: string): Promise<{ opened: boolean }> {
      const run = repo.latest(ticketId);
      if (!run?.pipeline_id) throw refusal('NOT_RUNNING', 'the ticket has no worca run yet');
      try {
        await deps.ensureWorca();
        const url = await deps.runUrl(run.pipeline_id);
        return { opened: url !== null && deps.openExternal(url) };
      } catch (e) {
        throw external(e);
      }
    },

    status(spaceId: string): AgentRun[] {
      const queue = repo.queued();
      return repo.latestInSpace(spaceId).map((r) => view(r, queue));
    },
    runs: (ticketId: string): AgentRun[] => repo.forTicket(ticketId).map((r) => view(r)),
  };
}
