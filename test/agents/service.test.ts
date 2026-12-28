/** The bridge end to end, on the fake worca and the fake GitHub: PLAN-worca-bridge's acceptance criteria. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeWorca, type FakeWorca } from '../fake-worca/server';
import { me } from './bench';
import { type Bridge, type BridgeOptions, createBridge, createFakePulls, type FakePulls, opensPr } from './harness';

let fake: FakeWorca;
let gh: FakePulls;
let b: Bridge;
let cleanup: (() => void)[] = [];
const until = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 10 });
/** Long enough for anything wrongly started to show up. */
const settle = () => new Promise((r) => setTimeout(r, 120));
const open = (options: BridgeOptions = {}): Bridge => {
  const bridge = createBridge(fake, gh, options);
  cleanup.push(() => bridge.close());
  return bridge;
};
const starts = () => fake.count('POST', '/api/run');

beforeEach(async () => {
  fake = createFakeWorca();
  gh = createFakePulls();
  await fake.start();
});
afterEach(async () => {
  for (const c of cleanup.reverse()) c();
  cleanup = [];
  await fake.stop({ crash: true });
});

describe('a run from Ready to Done', () => {
  it('starts, asks, takes the answer from PPM, opens the PR, and a merge on GitHub ends it', async () => {
    b = open();
    fake.autoplay = 'question';
    opensPr(fake, gh);
    const t = b.readyTicket('fix it');
    await b.request(t);
    await until(() => expect(b.status(t)).toBe('needs_human'));
    expect(fake.lastRun().body).toMatchObject({
      projectDir: 'C:/repo',
      title: '[TRV-1] fix it',
      workflowId: 'wf_default',
      humanInLoop: true,
      tags: ['ppm-ticket:TRV-1'],
      pr: { open: 'ready' },
      syncBeforeStart: true,
      // Never left out: worca would take whatever the clone has checked out.
      sourceBranch: 'main',
      syncPolicy: 'origin',
      mock: true,
    });
    expect(fake.lastRun().body.promptMarkdown).toContain('# fix it');
    expect(Object.keys(fake.lastRun().body)).not.toContain('allowUnguardedEngine');

    const q = b.run(t)?.question;
    expect(q).toMatchObject({ kind: 'clarify', answerable: true });
    await expect(
      b.agents.answer({ ticketId: t.id, questionId: q?.id ?? '', answers: [{ id: 'invalid-input', choice: 'x' }] }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    // Dragging the card back to In progress answers nothing: refused, with the reason on the dimmed column.
    expect(b.tickets.get(t.id, me).drops.refused.find((d) => d.status === 'in_progress')?.refusal.reason).toBe(
      'AGENT_NOT_AT_WORK',
    );
    expect(() => b.act(t, 'agent_answered')).toThrow();
    const answers = (q?.questions ?? []).map((x) => ({ id: x.id, choice: x.options[0] ?? 'x' }));
    await b.agents.answer({ ticketId: t.id, questionId: q?.id ?? '', answers });

    await until(() => expect(b.status(t)).toBe('in_review'));
    expect(b.actions(t).slice(3)).toEqual(['agent_starts', 'stuck_ask_human', 'agent_answered', 'pr_opened']);
    const answered = b.tickets.events(t.id).find((e) => e.action === 'agent_answered');
    expect(answered).toMatchObject({ actorKind: 'human', payload: { answers: [{ answer: answers[0]?.choice }, {}] } });
    expect(b.attention).toEqual(['TRV-1 needs_human', 'TRV-1 in_review']);
    await until(() => expect(b.tickets.get(t.id, me).pr).toMatchObject({ number: 7, canMerge: true }));
    expect(b.tickets.get(t.id, me).pr?.updatedBy).toEqual({ attempt: 1, kind: 'new' });

    await b.agents.watchPrs();
    expect(b.status(t)).toBe('in_review');
    gh.merge(gh.pulls[0] as never);
    await b.agents.watchPrs();
    expect(b.status(t)).toBe('done');
    expect(b.lastEvent(t)).toMatchObject({ action: 'pr_merged', actorKind: 'system' });
  });

  it('five quick clicks make one row and one run', async () => {
    b = open();
    const t = b.readyTicket('once');
    await Promise.all([1, 2, 3, 4, 5].map(() => b.request(t)));
    await until(() => expect(b.status(t)).toBe('in_progress'));
    await settle();
    expect(b.agents.runs(t.id)).toHaveLength(1);
    expect(starts()).toBe(1);
  });

  it('one at a time, in Ready order; reordering changes who is next', async () => {
    b = open({ max: 1 });
    const [x, y, z] = [b.readyTicket('x'), b.readyTicket('y'), b.readyTicket('z')];
    await b.request(z);
    await b.request(x);
    await b.request(y);
    // z was asked for first and had the only slot; x and y wait in column order.
    expect([x, y].map((t) => b.run(t)?.queuePosition)).toEqual([1, 2]);
    b.tickets.reorder({ id: y.id, expectedVersion: y.version, prevId: null, nextId: x.id });
    expect([x, y].map((t) => b.run(t)?.queuePosition)).toEqual([2, 1]);
    await until(() => expect(b.status(z)).toBe('in_progress'));
    await settle();
    expect(starts()).toBe(1);
    fake.fail(fake.lastRun(), 'boom');
    await until(() => expect(b.status(y)).toBe('in_progress'));
    expect(b.status(x)).toBe('ready');
    fake.fail(fake.lastRun(), 'boom');
    await until(() => expect(b.status(x)).toBe('in_progress'));
    expect(b.lastEvent(z)).toMatchObject({ action: 'stuck_ask_human', payload: { reason: 'ERROR', detail: 'boom' } });
  });

  it('ignores everybody else’s runs on the same server', async () => {
    b = open();
    const t = b.readyTicket('mine');
    fake.send({ type: 'run-created', runId: 'other', tags: ['team:web'] });
    fake.send({ type: 'state', runId: 'other', id: 'aaaaaaaa', status: 'running' });
    fake.send({ type: 'question', runId: 'other', id: 'q', kind: 'clarify', questions: [] });
    await settle();
    expect(b.status(t)).toBe('ready');
    expect(b.agents.runs(t.id)).toEqual([]);
  });

  it('a question PPM cannot answer is marked for worca, and an answer given there moves the ticket on', async () => {
    b = open();
    const t = b.readyTicket('plan');
    await b.request(t);
    await until(() => expect(b.run(t)?.hasPipeline).toBe(true));
    const run = fake.lastRun();
    fake.send({ type: 'question', runId: run.runId, id: 'plan-1', kind: 'plan' });
    await until(() => expect(b.status(t)).toBe('needs_human'));
    expect(b.run(t)?.question).toMatchObject({ answerable: false });
    fake.send({ type: 'question-resolved', runId: run.runId, id: 'plan-1', reason: 'answered' });
    await until(() => expect(b.status(t)).toBe('in_progress'));
    expect(b.lastEvent(t)).toMatchObject({ action: 'agent_answered', payload: { via: 'worca' } });
  });
});

describe('starts that do not happen', () => {
  it('a refusal leaves the ticket in Ready with worca’s message, and nothing in starting', async () => {
    b = open();
    fake.refuseRun = { status: 409, body: { error: 'claude is not signed in', code: 'engine-refused' } };
    const t = b.readyTicket('refused');
    await b.request(t);
    await until(() => expect(b.run(t)?.state).toBe('error'));
    expect(b.run(t)).toMatchObject({ problem: 'START_REFUSED', errorText: 'claude is not signed in' });
    expect(b.status(t)).toBe('ready');
    expect(b.repo.allActive()).toEqual([]);
    // Asking again is a new attempt.
    await b.request(b.fresh(t));
    await until(() => expect(b.status(t)).toBe('in_progress'));
    expect(b.run(t)?.attempt).toBe(2);
  });

  it('a lost answer: the run is found by its tag, and never started twice', async () => {
    b = open();
    fake.dropRunAnswer = true;
    const t = b.readyTicket('lost');
    await b.request(t);
    await until(() => expect(b.status(t)).toBe('in_progress'));
    expect(b.run(t)).toMatchObject({ state: 'running', attempt: 1 });
    expect(b.repo.latest(t.id)?.pipeline_id).toBe(fake.lastRun().pipelineId);
    expect(starts()).toBe(1);
  });

  it('a start nobody confirms ends as an error, still in Ready', async () => {
    b = open({ timings: { confirmMs: 50 } });
    fake.dropRunAnswer = true;
    const t = b.readyTicket('vanished');
    await b.request(t);
    fake.db.clear();
    fake.live.clear();
    await until(() => expect(fake.count('POST', '/api/run')).toBe(1));
    fake.db.clear();
    fake.live.clear();
    await new Promise((r) => setTimeout(r, 80));
    await b.agents.reconcile();
    expect(b.run(t)).toMatchObject({ state: 'error', problem: 'START_NOT_CONFIRMED' });
    expect(b.status(t)).toBe('ready');
  });

  it('a moved or missing clone is refused before worca is asked', async () => {
    b = open();
    const t = b.readyTicket('no folder');
    b.project.root = null;
    await expect(b.request(t)).rejects.toMatchObject({ details: { code: 'PROJECT_DIR_INVALID' } });
    b.project.root = 'C:/';
    await expect(b.request(t)).rejects.toMatchObject({ code: 'REFUSED' });
    expect(starts()).toBe(0);
  });

  it('an unhealthy system and a stale version are refused', async () => {
    b = open();
    const t = b.readyTicket('x');
    await expect(b.agents.requestStart({ id: t.id, expectedVersion: 0 }, me)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    b.setHealth(['NO_PUSH']);
    await expect(b.request(t)).rejects.toMatchObject({ code: 'REFUSED', details: { reason: 'NO_PUSH' } });
  });

  it('without worca the card says so', async () => {
    await fake.stop();
    b = open();
    const t = b.readyTicket('x');
    await b.request(t);
    await until(() => expect(b.run(t)).toMatchObject({ state: 'error', problem: 'WORCA_UNAVAILABLE' }));
    expect(b.status(t)).toBe('ready');
  });
});

describe('pause, retry, stop', () => {
  const started = async (title = 'x') => {
    const t = b.readyTicket(title);
    await b.request(t);
    await until(() => expect(b.run(t)?.state).toBe('running'));
    await until(() => expect(b.run(t)?.hasPipeline).toBe(true));
    return t;
  };

  it('Retry resumes a paused run instead of starting over', async () => {
    b = open();
    const t = await started();
    const run = fake.lastRun();
    const first = run.runId;
    fake.pause(run, 'usage_limit', 'Usage limit reached', '2026-12-26T18:00:00.000Z');
    await until(() => expect(b.status(t)).toBe('needs_human'));
    expect(b.run(t)).toMatchObject({ pauseReason: 'usage_limit', limitResetAt: '2026-12-26T18:00:00.000Z' });
    await settle();
    expect(fake.count('POST', '/api/resume')).toBe(0);

    b.act(t, 'retry');
    await until(() => expect(b.status(t)).toBe('in_progress'));
    await until(() => expect(b.run(t)?.state).toBe('running'));
    expect(run.runId).not.toBe(first);
    expect(b.agents.runs(t.id)).toHaveLength(1);
    expect(starts()).toBe(1);
  });

  it('a resume refused by a cost limit stays resumable; one that cannot go on makes room for a new run', async () => {
    b = open();
    const t = await started();
    fake.pause(fake.lastRun(), 'cost_pipeline');
    await until(() => expect(b.status(t)).toBe('needs_human'));
    fake.refuseResume = { status: 403, body: { error: 'total cost limit reached' } };
    b.act(t, 'retry');
    await until(() => expect(b.run(t)).toMatchObject({ state: 'paused', problem: 'START_REFUSED' }));
    expect(b.status(t)).toBe('ready');
    fake.refuseResume = { status: 400, body: { error: 'pipeline has no resume point' } };
    await b.request(b.fresh(t));
    await until(() => expect(b.run(t)?.state).toBe('error'));
    await b.request(b.fresh(t));
    await until(() => expect(b.run(t)).toMatchObject({ attempt: 2, state: 'running' }));
  });

  it('Stop ends a live run, a paused one, and takes a queued one out of the queue', async () => {
    b = open({ max: 1 });
    const t = await started();
    const queued = b.readyTicket('queued');
    await b.request(queued);
    expect(await b.agents.stopRun(queued.id)).toMatchObject({ state: 'stopped' });
    expect(b.status(queued)).toBe('ready');
    expect(await b.agents.stopRun(t.id)).toMatchObject({ state: 'stopped' });
    expect(b.status(t)).toBe('needs_human');
    await expect(b.agents.stopRun(t.id)).rejects.toMatchObject({ details: { code: 'NOT_RUNNING' } });

    const p = await started('paused');
    fake.pause(fake.lastRun());
    await until(() => expect(b.status(p)).toBe('needs_human'));
    expect(await b.agents.stopRun(p.id)).toMatchObject({ state: 'stopped' });
    expect(fake.lastRun().status).toBe('stopped');
  });

  it('back to the backlog withdraws a queued run; asking for info ends a paused one', async () => {
    b = open({ max: 1 });
    const t = await started();
    const queued = b.readyTicket('queued');
    await b.request(queued);
    b.act(queued, 'back_to_backlog');
    expect(b.run(queued)?.state).toBe('stopped');
    fake.pause(fake.lastRun());
    await until(() => expect(b.status(t)).toBe('needs_human'));
    b.act(t, 'rework', { question: 'Which one?' });
    expect(b.run(t)?.state).toBe('stopped');
    await until(() => expect(fake.lastRun().status).toBe('stopped'));
  });
});

describe('a run nobody wants any more', () => {
  /** A start worca is still working on: `go` lets it answer. */
  const slowStart = () => {
    let go = () => {};
    const gate = new Promise<void>((r) => {
      go = r;
    });
    fake.beforeRun = () => gate;
    return go;
  };

  it('back to the backlog while worca is starting it: it is stopped as soon as worca names it', async () => {
    b = open();
    const go = slowStart();
    const t = b.readyTicket('changed my mind');
    await b.request(t);
    await until(() => expect(starts()).toBe(1));
    b.act(t, 'back_to_backlog');
    go();
    await until(() => expect(fake.lastRun().status).toBe('stopped'));
    await until(() => expect(b.repo.stopPending()).toEqual([]));
    expect(b.run(t)).toMatchObject({ state: 'stopped', problem: null });
    expect(b.status(t)).toBe('backlog');
  });

  it('withdrawn before worca was asked: it never is', async () => {
    b = open();
    let ready = () => {};
    b.project.defaultBranch = new Promise<string>((r) => {
      ready = () => r('main');
    }) as never;
    const t = b.readyTicket('early');
    await b.request(t);
    await until(() => expect(b.run(t)?.state).toBe('starting'));
    b.act(t, 'back_to_backlog');
    ready();
    await until(() => expect(b.run(t)?.state).toBe('stopped'));
    await settle();
    expect(starts()).toBe(0);
  });

  it('wanted again before worca answered: the same start goes on', async () => {
    b = open();
    const go = slowStart();
    const t = b.readyTicket('after all');
    await b.request(t);
    await until(() => expect(starts()).toBe(1));
    b.act(t, 'back_to_backlog');
    b.act(t, 'mark_ready');
    await b.request(b.fresh(t));
    go();
    await until(() => expect(b.status(t)).toBe('in_progress'));
    expect(starts()).toBe(1);
    expect(b.agents.runs(t.id)).toHaveLength(1);
  });

  it('a stop worca could not hear is sent again when it is back, also to a run it resumed by itself', async () => {
    b = open();
    fake.autoplay = 'question';
    const t = b.readyTicket('given up');
    await b.request(t);
    await until(() => expect(b.status(t)).toBe('needs_human'));
    await fake.stop();
    b.act(t, 'rework', { question: 'Which one?' });
    expect(b.run(t)?.state).toBe('stopped');
    await settle();
    expect(b.repo.stopPending()).toHaveLength(1);
    await fake.start();
    fake.autoResume();
    await until(() => expect(fake.lastRun().status).toBe('stopped'));
    await until(() => expect(b.repo.stopPending()).toEqual([]));
    expect(b.status(t)).toBe('needs_info');
  });

  it('Stop ends an interrupted run, which worca itself refuses to stop, so Retry starts over', async () => {
    b = open();
    const t = b.readyTicket('crashed');
    await b.request(t);
    await until(() => expect(b.run(t)?.hasPipeline).toBe(true));
    await fake.stop({ crash: true });
    await fake.start();
    await until(() => expect(b.run(t)?.state).toBe('interrupted'));
    expect(await b.agents.stopRun(t.id)).toMatchObject({ state: 'stopped' });
    await settle();
    await b.agents.reconcile();
    expect(b.repo.stopPending()).toEqual([]);
    b.act(t, 'retry');
    await until(() => expect(b.run(t)).toMatchObject({ attempt: 2, state: 'running' }));
    expect(starts()).toBe(2);
  });
});

describe('the system while a ticket waits', () => {
  it('turned unhealthy in the queue: worca is not asked, and the card says why', async () => {
    b = open({ max: 1 });
    const first = b.readyTicket('first');
    await b.request(first);
    const t = b.readyTicket('second');
    await b.request(t);
    await until(() => expect(b.status(first)).toBe('in_progress'));
    b.setHealth(['GH_NOT_AUTHED']);
    await b.agents.stopRun(first.id);
    await until(() => expect(b.run(t)).toMatchObject({ state: 'error', problem: 'START_REFUSED' }));
    expect(b.status(t)).toBe('ready');
    expect(starts()).toBe(1);
  });

  it('turned unhealthy after worca was asked: the ticket still follows its run', async () => {
    b = open();
    fake.beforeRun = async () => void b.setHealth(['GH_NOT_AUTHED']);
    const t = b.readyTicket('going');
    await b.request(t);
    await until(() => expect(b.status(t)).toBe('in_progress'));
  });
});

describe('restarts', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm-agents-'));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  });

  it('PPM killed mid-run comes back to the right state, however far the run got, without starting anything', async () => {
    opensPr(fake, gh);
    const file = path.join(dir, 'ppm.db');
    const first = createBridge(fake, gh, { file, max: 5 });
    const names = ['still running', 'asked', 'failed', 'finished', 'stopped'] as const;
    const t = Object.fromEntries(names.map((n) => [n, first.readyTicket(n)]));
    for (const n of names) await first.request(t[n] as never);
    await until(() => expect(names.map((n) => first.run(t[n] as never)?.hasPipeline)).toEqual(names.map(() => true)));
    const runOf = (n: string) => [...fake.db.values()].find((r) => r.body.title.endsWith(n)) as never;
    first.close();

    fake.toQuestion(runOf('asked'));
    fake.fail(runOf('failed'), 'boom');
    fake.finish(runOf('finished'));
    Object.assign(runOf('stopped') as object, { status: 'stopped' });
    fake.live.delete((runOf('stopped') as { runId: string }).runId);

    b = open({ file, max: 5 });
    await until(() =>
      expect(names.map((n) => b.status(t[n] as never))).toEqual([
        'in_progress',
        'needs_human',
        'needs_human',
        'in_review',
        'needs_human',
      ]),
    );
    expect(b.run(t.asked as never)?.question?.questions).toHaveLength(2);
    expect(starts()).toBe(5);
  });

  it('a worca stop moves no ticket; its next start resumes the run, with one live run per pipeline', async () => {
    b = open();
    const [t, waiting] = [b.readyTicket('working'), b.readyTicket('waiting')];
    await b.request(t);
    await b.request(waiting);
    await until(() => expect([b.run(t)?.hasPipeline, b.run(waiting)?.hasPipeline]).toEqual([true, true]));
    fake.toQuestion([...fake.db.values()].find((r) => r.body.title.endsWith('waiting')) as never);
    await until(() => expect(b.status(waiting)).toBe('needs_human'));
    const before = [b.actions(t), b.actions(waiting)];

    await fake.stop();
    await until(() => expect(b.run(t)?.pauseReason).toBe('drain'));
    await b.agents.reconcile();
    expect([b.status(t), b.status(waiting)]).toEqual(['in_progress', 'needs_human']);

    await fake.start();
    fake.autoResume();
    await until(() => expect(b.run(t)?.state).toBe('running'));
    const w = [...fake.live.values()].find((r) => r.body.title.endsWith('waiting')) as never;
    await until(() => expect(b.repo.latest(waiting.id)?.live_run_id).toBe((w as { runId: string }).runId));
    fake.toQuestion(w);
    await until(() => expect(b.run(waiting)?.question).not.toBeNull());
    expect([b.actions(t), b.actions(waiting)]).toEqual(before);
    expect(fake.count('POST', '/api/resume')).toBe(0);
    expect(new Set([...fake.live.values()].map((r) => r.pipelineId)).size).toBe(fake.live.size);
  });

  it('worca dies before it names the pipeline: the run gives its slot back and asks for a person', async () => {
    b = open({ max: 1, timings: { confirmMs: 20 } });
    fake.noPipelineId = true;
    const t = b.readyTicket('nameless');
    await b.request(t);
    await until(() => expect(b.status(t)).toBe('in_progress'));
    await b.agents.reconcile();
    expect(b.run(t)?.state).toBe('running');
    await fake.stop({ crash: true });
    fake.db.clear();
    await fake.start();
    await settle();
    await b.agents.reconcile();
    expect(b.run(t)).toMatchObject({ state: 'error', problem: 'START_NOT_CONFIRMED' });
    expect(b.status(t)).toBe('needs_human');
    expect(b.repo.slotsTaken()).toBe(0);
  });

  it('a drained run worca does not resume asks for a person, once worca has had its chance', async () => {
    b = open({ timings: { drainMs: 60 } });
    const t = b.readyTicket('x');
    await b.request(t);
    await until(() => expect(b.run(t)?.hasPipeline).toBe(true));
    await fake.stop();
    await until(() => expect(b.run(t)?.state).toBe('paused'));
    await fake.start();
    await until(() => expect(fake.endpoint()).not.toBeNull());
    await new Promise((r) => setTimeout(r, 250));
    await b.agents.reconcile();
    expect(b.status(t)).toBe('needs_human');
    b.act(t, 'retry');
    await until(() => expect(b.run(t)?.state).toBe('running'));
    expect(fake.count('POST', '/api/resume')).toBe(1);
  });
});
