/**
 * A pretend agent for the browser mock: it queues, starts, asks one question, "works" and opens a PR, each step after
 * `stepMs`. The ticket moves through the same workflow engine as in main. It imitates the results of
 * src/main/agents, not its insides: nothing here talks to worca, git or GitHub.
 */
import {
  isActiveState,
  type RunProblem,
  readMaxConcurrent,
  SETTING_MAX_CONCURRENT,
  SETTING_MOCK_MODE,
  takesSlot,
} from '../../shared/agents';
import type {
  AgentQuestion,
  AgentRun,
  EventName,
  EventPayload,
  PpmHandlers,
  Ticket,
  WorcaStatus,
} from '../../shared/api';
import { PpmFailure } from '../../shared/result';
import { type Actor, localHuman } from '../../shared/workflow/machine';
import { MOCK_REVIEW_KEY, type MockTicketsBridge } from './mock-tickets';

type AgentChannels =
  | 'tickets.requestAgentStart'
  | 'tickets.mergePr'
  | 'agents.status'
  | 'agents.runs'
  | 'agents.answer'
  | 'agents.stop'
  | 'agents.openInWorca'
  | 'agents.refreshPr'
  | 'agents.reopenPr'
  | 'worca.status'
  | 'worca.start'
  | 'worca.doctor';

export interface MockAgentSeed {
  /** How long the agent spends on each step. Default 1500 ms, so a person can watch it. */
  stepMs?: number;
  worca?: Partial<WorcaStatus>;
}

const WORCA: Actor = { kind: 'agent', id: 'worca' };

const QUESTION: Omit<AgentQuestion, 'id'> = {
  kind: 'clarify',
  answerable: true,
  questions: [
    {
      id: 'where',
      question: 'Where should this show first?',
      options: ['Everywhere at once', 'Only on the details page'],
      allowFreeText: true,
      recommended: 'Only on the details page',
    },
    {
      id: 'tests',
      question: 'Should the change come with tests?',
      options: ['Yes', 'No'],
      allowFreeText: false,
      recommended: 'Yes',
    },
  ],
};

export function createMockAgents(deps: {
  emit: <E extends EventName>(event: E, payload: EventPayload<E>) => void;
  tickets: MockTicketsBridge;
  setting: (key: string) => unknown;
  openUrl: (url: string) => { opened: boolean };
  seed?: MockAgentSeed;
}) {
  const { emit, tickets } = deps;
  const stepMs = deps.seed?.stepMs ?? 1500;
  const me = localHuman();
  /** Oldest first. */
  const runs: AgentRun[] = [];
  let nextId = 1;
  let worca: WorcaStatus = {
    state: 'online',
    origin: 'attached',
    port: 4317,
    home: '~/.worca-cc',
    version: '1.22.0',
    support: 'ok',
    supported: '1.22.x',
    problem: null,
    message: null,
    ...deps.seed?.worca,
  };

  const refused = (code: string, message: string) =>
    new PpmFailure('REFUSED', message, { code, reason: null, message });
  const iso = () => new Date().toISOString();
  const of = (ticketId: string) => runs.filter((r) => r.ticketId === ticketId);
  const latest = (ticketId: string) => of(ticketId).at(-1);
  const active = (ticketId: string) => of(ticketId).find((r) => isActiveState(r.state));

  /** The queue follows the Ready column, top first. */
  const queue = () => {
    const rank = (r: AgentRun) => tickets.load(r.ticketId).rank ?? '';
    return runs.filter((r) => r.state === 'queued').sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
  };
  const view = (r: AgentRun): AgentRun => {
    const at = queue().indexOf(r);
    return { ...r, queuePosition: at === -1 ? null : at + 1 };
  };
  const change = (r: AgentRun, patch: Partial<AgentRun>): AgentRun => {
    Object.assign(r, patch);
    emit('agents.changed', { ticketId: r.ticketId });
    return r;
  };

  /** Do `next` after one step, unless something else happened to the run meanwhile. */
  const later = (r: AgentRun, next: () => void) => {
    const { state, step } = r;
    setTimeout(() => {
      if (r.state === state && r.step === step) next();
    }, stepMs);
  };

  const spend = (r: AgentRun) => ({
    costUsd: Math.round((r.costUsd + 0.21) * 100) / 100,
    activeMs: r.activeMs + 48_000,
  });

  function tick(): void {
    const max = readMaxConcurrent(deps.setting(SETTING_MAX_CONCURRENT));
    for (const r of queue()) {
      if (runs.filter((x) => takesSlot(x.state)).length >= max) return;
      launch(r);
    }
  }

  function launch(r: AgentRun): void {
    if (worca.problem) {
      const message = worca.message ?? 'worca is not available';
      change(r, { state: 'error', problem: 'WORCA_UNAVAILABLE', errorText: message, endedAt: iso() });
      return;
    }
    change(r, { state: 'starting' });
    later(r, () => {
      change(r, {
        state: 'running',
        step: r.kind === 'changes' ? 'implementer' : 'planner',
        startedAt: r.startedAt ?? iso(),
        hasPipeline: true,
        pauseReason: null,
        pauseDetail: null,
        ...spend(r),
      });
      const t = tickets.load(r.ticketId);
      if (t.status === 'ready') tickets.move(t.id, 'agent_starts', WORCA, { attempt: r.attempt });
      later(r, () => (t.agentAskQuestions && r.kind === 'new' && r.attempt === 1 ? askQuestion(r) : work(r)));
    });
  }

  function askQuestion(r: AgentRun): void {
    change(r, { state: 'waiting', question: { ...QUESTION, id: `question-${r.id}` } });
    tickets.move(r.ticketId, 'stuck_ask_human', WORCA, {
      reason: 'QUESTION',
      attempt: r.attempt,
      detail: QUESTION.questions.map((q) => q.question).join('\n'),
    });
  }

  function work(r: AgentRun): void {
    change(r, { state: 'running', step: 'implementer', question: null, ...spend(r) });
    later(r, () => {
      change(r, { step: 'reviewer', ...spend(r) });
      later(r, () => finish(r));
    });
  }

  function finish(r: AgentRun): void {
    const t = tickets.load(r.ticketId);
    const before = tickets.pr(t.id);
    const pr = tickets.putPr(t.id, {
      state: 'open',
      draft: before ? before.draft : t.agentPrMode === 'draft',
      headSha: `${r.id}-head`,
      additions: (before?.additions ?? 0) + 34,
      deletions: (before?.deletions ?? 0) + 6,
      changedFiles: (before?.changedFiles ?? 0) + 2,
      checks: { passed: 5, failed: 0, pending: 0 },
      canMerge: before ? !before.draft : t.agentPrMode !== 'draft',
      reasons: (before ? before.draft : t.agentPrMode === 'draft') ? ['DRAFT'] : [],
      updatedBy: { attempt: r.attempt, kind: r.kind },
    });
    change(r, {
      state: 'done',
      step: null,
      endedAt: iso(),
      branch: pr.headBranch,
      prNumber: pr.number,
      prUrl: pr.url,
      prState: 'open',
    });
    tickets.move(t.id, 'pr_opened', WORCA, {
      attempt: r.attempt,
      pr: pr.number,
      ...(r.kind === 'changes' ? { updatedPr: true } : {}),
    });
    tick();
  }

  function enqueue(ticket: Ticket): void {
    const going = active(ticket.id);
    if (going && going.state !== 'paused' && going.state !== 'interrupted') return;
    if (going) change(going, { state: 'queued', problem: null, errorText: null });
    else {
      const pr = tickets.pr(ticket.id);
      const run = blank(ticket, pr?.state === 'open' ? 'changes' : 'new');
      runs.push(run);
      change(run, pr?.state === 'open' ? { branch: pr.headBranch } : {});
    }
    // Answer the click first: "Queued" shows before "Starting…".
    setTimeout(tick, 0);
  }

  const blank = (ticket: Ticket, kind: AgentRun['kind']): AgentRun => ({
    id: `run-${nextId++}`,
    ticketId: ticket.id,
    attempt: of(ticket.id).length + 1,
    kind,
    state: 'queued',
    queuePosition: null,
    step: null,
    pauseReason: null,
    pauseDetail: null,
    limitResetAt: null,
    question: null,
    problem: null,
    errorText: null,
    costUsd: 0,
    activeMs: 0,
    branch: null,
    prNumber: null,
    prUrl: null,
    prState: null,
    mock: deps.setting(SETTING_MOCK_MODE) === true,
    hasPipeline: false,
    requestedAt: iso(),
    startedAt: null,
    endedAt: null,
  });

  /** The run ends here and the ticket asks for a person. */
  function stuck(r: AgentRun, patch: Partial<AgentRun>, reason: string): void {
    change(r, { step: null, question: null, ...patch });
    tickets.move(r.ticketId, 'stuck_ask_human', WORCA, {
      reason,
      attempt: r.attempt,
      ...(r.errorText ? { detail: r.errorText } : {}),
    });
    tick();
  }

  const need = (ticketId: string): AgentRun => {
    const r = active(ticketId);
    if (!r) throw refused('NOT_RUNNING', 'the agent is not running');
    return r;
  };
  const setWorca = (patch: Partial<WorcaStatus>): WorcaStatus => {
    worca = { ...worca, ...patch };
    emit('worca.changed', worca);
    return worca;
  };
  const wait = () => new Promise((done) => setTimeout(done, stepMs));

  const handlers: Pick<PpmHandlers, AgentChannels> = {
    'tickets.requestAgentStart': ({ id, expectedVersion }) => {
      enqueue(tickets.check(id, expectedVersion, 'agent_starts'));
      return tickets.load(id);
    },
    'tickets.mergePr': async ({ id, expectedVersion, sha, markReady }) => {
      tickets.check(id, expectedVersion, 'merge_pr');
      await wait();
      if (markReady && tickets.pr(id)?.draft) tickets.putPr(id, { draft: false, canMerge: true, reasons: [] });
      const pr = tickets.pr(id);
      if (!pr || pr.headSha !== sha) throw refused('HEAD_CHANGED', 'the head moved');
      if (!pr.canMerge) throw refused('NOT_MERGEABLE', 'GitHub refuses the merge');
      tickets.move(id, 'merge_pr', me, { pr: pr.number });
      tickets.putPr(id, { state: 'merged', canMerge: false, reasons: ['CLOSED'] });
      const run = latest(id);
      if (run) change(run, { prState: 'merged' });
      return tickets.load(id);
    },
    'agents.status': ({ spaceId }) =>
      tickets
        .all()
        .filter((t) => t.spaceId === spaceId)
        .flatMap((t) => latest(t.id) ?? [])
        .map(view),
    'agents.runs': ({ ticketId }) => of(ticketId).map(view).reverse(),
    'agents.answer': ({ ticketId, questionId, answers }) => {
      const r = need(ticketId);
      if (r.question?.id !== questionId) throw refused('STALE', 'that question is no longer open');
      const texts = new Map(r.question.questions.map((q) => [q.id, q.question]));
      if (answers.length !== texts.size || !answers.every((a) => texts.has(a.id))) {
        throw new PpmFailure('VALIDATION', 'every question needs one answer');
      }
      work(r);
      tickets.move(ticketId, 'agent_answered', me, {
        attempt: r.attempt,
        answers: answers.map((a) => ({ question: texts.get(a.id), answer: a.choice })),
      });
      return view(r);
    },
    'agents.stop': ({ ticketId }) => {
      const r = need(ticketId);
      if (r.state === 'queued') change(r, r.hasPipeline ? { state: 'paused' } : { state: 'stopped', endedAt: iso() });
      else stuck(r, { state: 'stopped', endedAt: iso() }, 'STOPPED');
      return view(r);
    },
    'agents.openInWorca': ({ ticketId }) => {
      if (!latest(ticketId)?.hasPipeline) throw refused('NOT_RUNNING', 'the ticket has no worca run yet');
      return deps.openUrl(`http://127.0.0.1:${worca.port ?? 4317}/`);
    },
    'agents.refreshPr': ({ ticketId }) => tickets.pr(ticketId),
    'agents.reopenPr': ({ ticketId }) => {
      if (!tickets.pr(ticketId)) throw new PpmFailure('NOT_FOUND', 'the ticket has no pull request');
      const pr = tickets.putPr(ticketId, { state: 'open', canMerge: true, reasons: [] });
      emit('agents.changed', { ticketId });
      return pr;
    },
    'worca.status': () => worca,
    'worca.start': async () => {
      if (worca.state === 'online' || worca.problem) return worca;
      setWorca({ state: 'starting' });
      await wait();
      return setWorca({ state: 'online', origin: 'started', port: worca.port ?? 4317, version: '1.22.0' });
    },
    'worca.doctor': () => ({ ok: true, output: 'claude  ok\ngit     ok\ngh      ok\n' }),
  };

  const seeded = tickets.all().find((t) => t.key === MOCK_REVIEW_KEY);
  const pr = seeded ? tickets.pr(seeded.id) : null;
  if (seeded && pr) {
    const at = iso();
    runs.push({
      ...blank(seeded, 'new'),
      state: 'done',
      costUsd: 0.84,
      activeMs: 372_000,
      branch: pr.headBranch,
      prNumber: pr.number,
      prUrl: pr.url,
      prState: 'open',
      hasPipeline: true,
      startedAt: at,
      endedAt: at,
    });
  }

  return {
    handlers,
    atWork: (ticketId: string) => active(ticketId)?.state === 'running',

    onMoved(ticket: Ticket, action: string): void {
      if (ticket.route === 'agent' && (action === 'retry' || action === 'request_changes')) {
        enqueue(ticket);
        return;
      }
      const run = active(ticket.id);
      if (!run) return;
      const gone = ticket.route !== 'agent' || ['submitted', 'needs_info', 'rejected', 'done'].includes(ticket.status);
      if (gone || (ticket.status === 'backlog' && run.state === 'queued')) {
        change(run, { state: 'stopped', question: null, step: null, endedAt: iso() });
        tick();
      }
    },

    /** Tests and design tools: things only worca can cause. */
    play: {
      worca: setWorca,
      pause(ticketId: string, reason: string, more: Partial<AgentRun> = {}): void {
        stuck(need(ticketId), { state: 'paused', pauseReason: reason, ...more }, 'PAUSED');
      },
      fail(ticketId: string, problem: RunProblem | null, message: string): void {
        const end = { state: problem === null ? ('error' as const) : ('done' as const), endedAt: iso() };
        stuck(need(ticketId), { ...end, problem, errorText: message }, problem ?? 'ERROR');
      },
      question(ticketId: string, question: Partial<AgentQuestion>): void {
        const r = need(ticketId);
        if (r.question) change(r, { question: { ...r.question, ...question } });
      },
    },
  };
}
