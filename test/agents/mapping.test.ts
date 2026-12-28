import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Mapped, mapSignal, type RunSignal, ticketSteps } from '../../src/main/agents/mapping';
import type { AgentRunRow } from '../../src/main/agents/repo';
import { ListedRunSchema, parseFrame } from '../../src/main/worca/contract';
import type { RunState } from '../../src/shared/agents';
import type { Status } from '../../src/shared/workflow/statuses';

const base: AgentRunRow = {
  id: 'r1',
  ticket_id: 't1',
  attempt: 1,
  kind: 'new',
  state: 'starting',
  pipeline_id: null,
  live_run_id: null,
  boot_id: null,
  tag: 'ppm-ticket:TRV-1',
  project_dir: 'C:/repo',
  title: '[TRV-1] x',
  mock: 0,
  stop_pending: 0,
  source_branch: null,
  base_sha: null,
  step: null,
  pause_reason: null,
  pause_detail: null,
  limit_reset_at: null,
  pending_question_json: null,
  problem: null,
  error_text: null,
  cost_usd: 0,
  active_ms: 0,
  feature_branch: null,
  pr_url: null,
  pr_number: null,
  pr_state: null,
  pr_head_sha: null,
  pr_json: null,
  requested_at: 'x',
  started_at: null,
  ended_at: null,
  updated_at: 'x',
};
const ctx = { bootId: 'boot-1', now: '2026-12-25T10:00:00.000Z' };
const map = (run: AgentRunRow, s: RunSignal): Mapped & { run: AgentRunRow } => {
  const m = mapSignal(run, s, ctx);
  return { ...m, run: { ...run, ...m.patch } };
};

/** Replay a recorded segment for one worca pipeline, applying the ticket steps as the service would. */
function replay(file: string, options: { pipeline?: string; twice?: boolean } = {}) {
  const text = fs.readFileSync(path.resolve(import.meta.dirname, '../fixtures/worca', file), 'utf8');
  const frames = text
    .trim()
    .split(/\r?\n/)
    .map((l) => parseFrame(JSON.parse(l)))
    .filter((f) => f !== null);
  const pipeline = options.pipeline ?? (frames.find((f) => f.type === 'state' && f.id !== null) as { id: string }).id;
  const runIds = new Set(frames.flatMap((f) => (f.type === 'state' && f.id === pipeline ? [f.runId] : [])));
  let run = base;
  let status: Status = 'ready';
  const actions: string[] = [];
  const states: RunState[] = [];
  let finishes = 0;
  const to = {
    agent_starts: 'in_progress',
    stuck_ask_human: 'needs_human',
    agent_answered: 'in_progress',
    pr_opened: 'in_review',
  };
  for (const f of frames) {
    if (f.type === 'hello' || f.type === 'run-created' || f.type === 'title' || !runIds.has(f.runId)) continue;
    for (let i = 0; i < (options.twice ? 2 : 1); i++) {
      const m = map(run, f);
      if (m.finish && i === 0) finishes++;
      run = m.run;
      if (states.at(-1) !== run.state) states.push(run.state);
      for (const s of ticketSteps(run, status)) {
        actions.push(s.action);
        status = to[s.action] as Status;
      }
    }
  }
  return { run, status, actions, states, finishes, pipeline };
}

describe('recorded runs', () => {
  it('clarify, answer, done', () => {
    const r = replay('02-run-clarify-done.ndjson');
    expect(r.actions).toEqual(['agent_starts', 'stuck_ask_human', 'agent_answered']);
    expect(r.states).toEqual(['running', 'waiting', 'running']);
    expect(r.finishes).toBe(1);
    expect(r.run).toMatchObject({ pipeline_id: r.pipeline, pending_question_json: null });
    expect(r.run.feature_branch).toMatch(/^worca-cc\//);
    expect(r.run.active_ms).toBeGreaterThan(0);
  });

  it('a person pauses and resumes: same pipeline, new live run', () => {
    const r = replay('03-run-pause-resume.ndjson');
    expect(r.actions.slice(0, 3)).toEqual(['agent_starts', 'stuck_ask_human', 'agent_answered']);
    expect(r.states).toContain('paused');
    expect(r.finishes).toBe(1);
  });

  it('stopped', () => {
    const r = replay('04-run-stop.ndjson');
    expect(r.run.state).toBe('stopped');
    expect(r.actions).toEqual(['agent_starts', 'stuck_ask_human']);
  });

  it('a server restart while waiting: the ticket stays in Needs human and the question comes back', () => {
    // The segment starts after the question was asked, so worca's first news here is the drain itself.
    const r = replay('05-restart-hello.ndjson', { pipeline: '0b2ef491' });
    expect(r.states).toEqual(expect.arrayContaining(['paused', 'waiting', 'running']));
    expect(r.states.indexOf('paused')).toBeLessThan(r.states.indexOf('waiting'));
  });

  it.each(['02-run-clarify-done.ndjson', '03-run-pause-resume.ndjson', '04-run-stop.ndjson'])(
    '%s: every frame delivered twice changes nothing',
    (file) => {
      const [a, b] = [replay(file), replay(file, { twice: true })];
      expect(b.actions).toEqual(a.actions);
      expect(b.run).toEqual(a.run);
    },
  );
});

const Q = {
  id: 'q1',
  kind: 'clarify',
  agent: null,
  questions: [{ id: 'a', question: 'Hard or soft delete?', recommended: null }],
};
const waiting: AgentRunRow = {
  ...base,
  state: 'waiting',
  pipeline_id: 'p1',
  live_run_id: 'live-1',
  started_at: ctx.now,
  pending_question_json: JSON.stringify(Q),
};

describe('drain and restart', () => {
  const drained = map(waiting, { type: 'done', runId: 'live-1', status: 'paused', reason: 'drain', detail: 'x' }).run;

  it('a drain keeps the question and asks nothing of the ticket', () => {
    expect(drained).toMatchObject({ state: 'paused', pause_reason: 'drain', live_run_id: null });
    expect(drained.pending_question_json).not.toBeNull();
    expect(ticketSteps(drained, 'needs_human')).toEqual([]);
    expect(ticketSteps(drained, 'in_progress')).toEqual([]);
  });

  it('the question a drain closes has not been answered', () => {
    expect(map(waiting, { type: 'question-resolved', runId: 'live-1', id: 'q1', reason: 'paused' }).patch).toEqual({});
  });

  it('back under a new run id it waits for its question again, instead of looking answered', () => {
    const back = map(drained, { type: 'live', runId: 'live-2', pipelineId: 'p1', question: null }).run;
    expect(back).toMatchObject({ state: 'waiting', live_run_id: 'live-2' });
    expect(ticketSteps(back, 'needs_human')).toEqual([]);
  });

  it('answered in worca while PPM was away: the same live run, no question', () => {
    const back = map(waiting, { type: 'live', runId: 'live-1', pipelineId: 'p1', question: null }).run;
    expect(back).toMatchObject({ state: 'running', pending_question_json: null });
    expect(ticketSteps(back, 'needs_human').map((s) => s.action)).toEqual(['agent_answered']);
  });
});

describe('from worca’s database', () => {
  const listed = (status: string, extra = {}) => ({
    type: 'listed' as const,
    run: ListedRunSchema.parse({ id: 'p1', status, branch: 'worca-cc/x', totalCostUsd: 1.5, ...extra }),
  });
  const running: AgentRunRow = { ...waiting, state: 'running', pending_question_json: null };

  it.each([
    ['paused', 'paused', 'stuck_ask_human'],
    ['interrupted', 'interrupted', 'stuck_ask_human'],
    ['stopped', 'stopped', 'stuck_ask_human'],
    ['error', 'error', 'stuck_ask_human'],
    ['running', 'running', undefined],
    ['something-new', 'running', undefined],
  ])('%s → %s', (status, state, action) => {
    const m = map(running, listed(status));
    expect(m.run).toMatchObject({ state, cost_usd: 1.5, feature_branch: 'worca-cc/x' });
    expect(ticketSteps(m.run, 'in_progress')[0]?.action).toBe(action);
  });

  it('done asks to finish the run', () => {
    expect(map(running, listed('done')).finish).toBe(true);
  });

  it('a paused run that is queued or being resumed stays so', () => {
    for (const state of ['queued', 'starting'] as const) {
      expect(map({ ...running, state }, listed('paused')).run.state).toBe(state);
    }
  });

  it('a usage limit carries its reset time', () => {
    const m = map(running, listed('paused', { pauseReason: 'usage_limit', limitResetAt: 1_798_200_000_000 }));
    expect(m.run).toMatchObject({ pause_reason: 'usage_limit', limit_reset_at: '2026-12-25T12:00:00.000Z' });
  });

  it('nothing reopens a finished run', () => {
    for (const state of ['done', 'stopped', 'error'] as const) {
      expect(mapSignal({ ...running, state }, listed('running'), ctx)).toEqual({ patch: {}, finish: false });
    }
  });
});

describe('ticketSteps', () => {
  const run = (patch: Partial<AgentRunRow>): AgentRunRow => ({ ...base, pipeline_id: 'p', ...patch });
  const steps = (r: AgentRunRow, s: Status) => ticketSteps(r, s).map((x) => x.action);

  it('a start moves the ticket only once worca has accepted it', () => {
    expect(steps(run({ state: 'starting' }), 'ready')).toEqual([]);
    expect(steps(run({ state: 'starting', live_run_id: 'x' }), 'ready')).toEqual(['agent_starts']);
  });

  it('a run that never started leaves the ticket in Ready', () => {
    expect(steps(run({ state: 'error', problem: 'START_REFUSED' }), 'ready')).toEqual([]);
  });

  it('finished with a PR, and without one', () => {
    expect(ticketSteps(run({ state: 'done', pr_number: 7 }), 'in_progress')).toEqual([
      { action: 'pr_opened', note: { attempt: 1, pr: 7 } },
    ]);
    expect(ticketSteps(run({ state: 'done', pr_number: 7, kind: 'changes' }), 'in_progress')[0]?.note).toMatchObject({
      updatedPr: true,
    });
    expect(ticketSteps(run({ state: 'done', problem: 'PR_NOT_OPENED' }), 'in_progress')[0]?.note).toMatchObject({
      reason: 'PR_NOT_OPENED',
    });
  });

  it('never touches a ticket that has moved on', () => {
    for (const status of ['done', 'in_review', 'backlog', 'needs_info'] as const) {
      for (const state of ['running', 'waiting', 'paused', 'stopped', 'done'] as const) {
        expect(steps(run({ state, live_run_id: 'x', pr_number: 1 }), status)).toEqual([]);
      }
    }
  });
});
