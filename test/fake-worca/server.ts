/**
 * A worca stand-in for the bridge tests: the HTTP routes and the WebSocket PPM uses, answering with frames recorded
 * from a real worca (test/fixtures/worca). A run's frames are the recorded ones with its own ids put in.
 *
 * It keeps a "database" of pipelines across stop()/start(), as worca does, and `listRuns` reads it the way
 * `worca runs --tag ppm-ticket --json` would, server or no server.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { type WebSocket, WebSocketServer } from 'ws';
import type { StartRunBody, WorcaEndpoint } from '../../src/main/worca/client';
import { type ListedRun, ListedRunSchema } from '../../src/main/worca/contract';

const FIXTURES = path.resolve(import.meta.dirname, '../fixtures/worca');
type Json = Record<string, unknown> & { type: string; runId?: string };
const readFixture = (name: string): Json[] =>
  fs
    .readFileSync(path.join(FIXTURES, name), 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((l) => JSON.parse(l) as Json);

/** Run A as recorded: start → clarify question → answer → done. */
const RUN_A = readFixture('02-run-clarify-done.ndjson');
const A_RUN = RUN_A.find((f) => f.type === 'run-created')?.runId as string;
const A_PIPELINE = RUN_A.find((f) => f.type === 'state' && f.id)?.id as string;
const A = RUN_A.filter((f) => f.runId === A_RUN);
const A_QUESTION = A.findIndex((f) => f.type === 'question');
const A_RESOLVED = A.findIndex((f) => f.type === 'question-resolved');

export interface FakeRun {
  runId: string;
  pipelineId: string;
  body: StartRunBody;
  tags: string[];
  status: string;
  pauseReason: string | null;
  pauseDetail: string | null;
  limitResetAt: string | null;
  startedAt: string;
  feature: string;
  question: Json | null;
  mergedBack: boolean;
  notMerged: { kind: string; reason: string } | null;
}

export interface Recorded {
  method: string;
  path: string;
  body: Record<string, unknown>;
  headers: http.IncomingHttpHeaders;
}

type Refusal = { status: number; body: Record<string, unknown> };

export function createFakeWorca() {
  const db = new Map<string, FakeRun>();
  const live = new Map<string, FakeRun>();
  const calls: Recorded[] = [];
  let server: http.Server | null = null;
  let wss: WebSocketServer | null = null;
  let bootId = randomUUID();
  let endpoint: WorcaEndpoint | null = null;

  const fake = {
    calls,
    db,
    live,
    /** How far a started run plays by itself: nothing, up to its question, or to the end. */
    autoplay: 'none' as 'none' | 'question' | 'done',
    /** The next POST /api/run (or resume) is refused with this. */
    refuseRun: null as Refusal | null,
    refuseResume: null as Refusal | null,
    refuseAnswer: null as Refusal | null,
    refusePush: null as Refusal | null,
    /** The next POST /api/run starts the run, then drops the connection without answering. */
    dropRunAnswer: false,
    /** What /pr-auto says after a run; a function of the run, or null for no record. */
    prOutcome: ((_run: FakeRun) => null) as (run: FakeRun) => Record<string, unknown> | null,
    onPush: ((_run: FakeRun) => {}) as (run: FakeRun) => void,
    /** A same-branch run lands on its source branch this long after `done`; null = it never does. */
    mergeBackMs: 5 as number | null,
    /** The work does not land, and worca records why. */
    mergeBackRefusal: null as { kind: string; reason: string } | null,
    /** Runs at the start of every POST /api/run and is waited for, like a slow fetch. */
    beforeRun: null as (() => Promise<void>) | null,
    /** The run gets no pipeline id: worca is about to die. */
    noPipelineId: false,

    endpoint: () => endpoint,
    bootId: () => bootId,
    count: (method: string, p: string) => calls.filter((c) => c.method === method && c.path === p).length,
    lastRun: (): FakeRun => {
      const r = [...db.values()].at(-1);
      if (!r) throw new Error('no run was started');
      return r;
    },

    /** worca's database as the CLI prints it. */
    listRuns: async (): Promise<ListedRun[]> =>
      [...db.values()].reverse().map((r) =>
        ListedRunSchema.parse({
          id: r.pipelineId,
          status: r.status,
          startedAt: r.startedAt,
          branch: r.feature,
          pauseReason: r.pauseReason,
          pauseDetail: r.pauseDetail,
          limitResetAt: r.limitResetAt,
          totalCostUsd: 0.25,
          totalActiveMs: 1000,
          projectKey: 'widgets-9932a0ba',
          tags: r.tags,
        }),
      ),

    async start(port = 0): Promise<void> {
      bootId = randomUUID();
      server = http.createServer((req, res) => void route(req, res));
      wss = new WebSocketServer({ server, path: '/ws' });
      wss.on('connection', (ws) => hello(ws));
      await new Promise<void>((r) => server?.listen(port, '127.0.0.1', r));
      endpoint = {
        host: '127.0.0.1',
        port: (server.address() as AddressInfo).port,
        token: `token-${bootId}`,
        version: '1.22.0',
      };
    },

    /** Like `worca ui stop`: pauses every live run with reason `drain`. With `crash`, it just dies. */
    async stop({ crash = false } = {}): Promise<void> {
      for (const run of [...live.values()]) {
        if (crash) run.status = 'interrupted';
        else fake.pause(run, 'drain', 'Paused while worca was stopping');
      }
      live.clear();
      endpoint = null;
      for (const c of wss?.clients ?? []) c.terminate();
      wss?.close();
      server?.closeAllConnections();
      await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
      server = null;
    },

    /** What worca does at boot: resume the runs its own stop paused, under new run ids. */
    autoResume(): void {
      for (const run of db.values()) if (run.status === 'paused' && run.pauseReason === 'drain') resume(run);
    },

    // --- driving a run -------------------------------------------------------------------------------------------

    toQuestion(run: FakeRun): void {
      play(run, A.slice(1, A_QUESTION + 1));
    },
    finish(run: FakeRun): void {
      run.question = null;
      play(run, A.slice(A_RESOLVED + 1));
    },
    pause(
      run: FakeRun,
      reason: string | null = null,
      detail: string | null = null,
      limitResetAt: string | null = null,
    ) {
      Object.assign(run, { status: 'paused', pauseReason: reason, pauseDetail: detail, limitResetAt });
      if (run.question) emit(run, { type: 'question-resolved', id: run.question.id, reason: 'paused' });
      end(run, { status: 'paused', reason, detail, limitEngine: null, limitResetAt });
    },
    fail(run: FakeRun, message: string): void {
      run.status = 'error';
      emit(run, { type: 'error', message });
      end(run, { status: 'error' });
    },
    /** Someone answered in worca's own page. */
    resolveQuestion(run: FakeRun): void {
      const id = run.question?.id;
      run.question = null;
      emit(run, { type: 'question-resolved', id, reason: 'answered' });
    },
    send: (frame: Record<string, unknown>) => broadcast(JSON.stringify(frame)),
    dropSockets(): void {
      for (const c of wss?.clients ?? []) c.terminate();
    },
  };

  const broadcast = (text: string) => {
    for (const c of wss?.clients ?? []) if (c.readyState === c.OPEN) c.send(text);
  };
  const emit = (run: FakeRun, frame: Record<string, unknown>) =>
    broadcast(JSON.stringify({ ...frame, runId: run.runId }));
  const end = (run: FakeRun, done: Record<string, unknown>) => {
    run.question = null;
    live.delete(run.runId);
    emit(run, { type: 'done', ...done });
  };

  /** Send recorded frames of run A as this run's own. */
  function play(run: FakeRun, frames: Json[]): void {
    for (const f of frames) {
      const text = JSON.stringify(f).replaceAll(A_RUN, run.runId).replaceAll(A_PIPELINE, run.pipelineId);
      const mine = JSON.parse(text) as Json;
      if (mine.type === 'question') run.question = mine;
      if (mine.type === 'state' && mine.branch) (mine.branch as Record<string, unknown>).feature = run.feature;
      if (mine.type === 'done') {
        run.status = 'done';
        live.delete(run.runId);
        if (run.body.sameAsSource && fake.mergeBackMs !== null) {
          setTimeout(() => {
            if (fake.mergeBackRefusal) run.notMerged = fake.mergeBackRefusal;
            else run.mergedBack = true;
          }, fake.mergeBackMs);
        }
      }
      broadcast(JSON.stringify(mine));
    }
  }

  function hello(ws: WebSocket): void {
    const runs = [...live.values()].map((r) => ({
      runId: r.runId,
      pipelineId: r.pipelineId,
      status: r.status,
      tags: r.tags,
      pendingQuestion: r.question,
    }));
    ws.send(JSON.stringify({ type: 'hello', bootId, serverMock: true, runs }));
  }

  const begin = (run: FakeRun) => {
    live.set(run.runId, run);
    db.set(run.pipelineId, run);
    emit(run, {
      type: 'run-created',
      title: run.body.title,
      projectDir: run.body.projectDir,
      status: 'starting',
      tags: run.tags,
    });
    emit(run, {
      type: 'state',
      id: null,
      status: 'running',
      phase: 'idle',
      steps: [],
      totalCostUsd: 0,
      totalActiveMs: 0,
      branch: null,
    });
  };
  const announce = (run: FakeRun) =>
    emit(run, {
      type: 'state',
      id: run.pipelineId,
      status: 'running',
      totalCostUsd: 0,
      totalActiveMs: 0,
      branch: { feature: run.feature },
    });

  function resume(run: FakeRun): void {
    Object.assign(run, { runId: randomUUID(), status: 'running', pauseReason: null, pauseDetail: null });
    begin(run);
    announce(run);
  }

  async function route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const url = (req.url ?? '').split('?')[0] as string;
    const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    calls.push({ method: req.method ?? '', path: url, body, headers: req.headers });
    const answer = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    // worca's own rule: an Origin must be its own page.
    if (req.headers.origin) return answer(403, { error: 'forbidden: worca is a localhost-only tool' });

    const key = `${req.method} ${url}`;
    if (key === 'GET /api/health') return answer(200, { name: '@worca/app', version: '1.22.0', pid: process.pid });
    if (key === 'POST /api/run') {
      await fake.beforeRun?.();
      const refusal = fake.refuseRun;
      fake.refuseRun = null;
      if (refusal) return answer(refusal.status, refusal.body);
      const b = body as unknown as StartRunBody;
      const pipelineId = randomUUID().slice(0, 8);
      const run: FakeRun = {
        runId: randomUUID(),
        pipelineId,
        body: b,
        tags: b.tags.map((t) => t.toLowerCase()),
        status: 'running',
        pauseReason: null,
        pauseDetail: null,
        limitResetAt: null,
        startedAt: new Date().toISOString(),
        feature: `worca-cc/run-${pipelineId}`,
        question: null,
        mergedBack: false,
        notMerged: null,
      };
      if (fake.dropRunAnswer) {
        fake.dropRunAnswer = false;
        // As after a crash of PPM: the run exists, and nobody was told.
        live.set(run.runId, run);
        db.set(run.pipelineId, run);
        req.socket.destroy();
        return;
      }
      begin(run);
      answer(200, { runId: run.runId });
      setTimeout(() => {
        if (fake.noPipelineId) return;
        announce(run);
        if (fake.autoplay === 'question' && b.humanInLoop) fake.toQuestion(run);
        else if (fake.autoplay !== 'none') fake.finish(run);
      }, 5);
      return;
    }
    if (key === 'POST /api/resume') {
      const refusal = fake.refuseResume;
      fake.refuseResume = null;
      if (refusal) return answer(refusal.status, refusal.body);
      const run = db.get(String(body.pipelineId));
      if (!run) return answer(404, { error: 'pipeline not found' });
      if (run.status !== 'paused' && run.status !== 'interrupted') {
        return answer(400, { error: `pipeline is "${run.status}", not resumable` });
      }
      resume(run);
      return answer(200, { ok: true, runId: run.runId, pipelineId: run.pipelineId });
    }
    if (key === 'POST /api/answer') {
      if (fake.refuseAnswer) {
        const r = fake.refuseAnswer;
        fake.refuseAnswer = null;
        return answer(r.status, r.body);
      }
      const run = live.get(String(body.runId));
      if (!run) return answer(400, { error: 'unknown runId' });
      if (run.question?.id !== body.id) return answer(409, { error: 'that question is over', code: 'STALE' });
      answer(200, { ok: true });
      fake.resolveQuestion(run);
      if (fake.autoplay !== 'none') setTimeout(() => fake.finish(run), 5);
      return;
    }
    if (key === 'POST /api/stop') {
      const run = live.get(String(body.runId)) ?? db.get(String(body.pipelineId));
      if (!run) return answer(400, { error: 'unknown runId' });
      const wasLive = live.has(run.runId);
      // worca's claim is `WHERE status = 'paused'`: an interrupted run cannot be stopped.
      if (!wasLive && run.status !== 'paused') return answer(409, { error: `pipeline is "${run.status}"` });
      run.status = 'stopped';
      if (wasLive) end(run, { status: 'stopped' });
      return answer(200, { ok: true, pipelineId: run.pipelineId, status: 'stopped' });
    }
    if (key === 'POST /api/push') {
      const run = db.get(String(body.id));
      if (!run?.mergedBack) return answer(409, { error: "the run's work is not on the branch (not merged back)" });
      if (fake.refusePush) return answer(fake.refusePush.status, fake.refusePush.body);
      fake.onPush(run);
      return answer(200, { ok: true, remote: 'origin', branch: run.body.sourceBranch });
    }
    const prAuto = /^\/api\/pipelines\/([^/]+)\/pr-auto$/.exec(url);
    if (prAuto) {
      const run = db.get(prAuto[1] as string);
      const outcome = run ? fake.prOutcome(run) : null;
      // An unknown run is a 404; a run without a PR record is `prAuto: null`.
      if (!run) return answer(404, { error: 'pipeline not found' });
      return answer(200, { prAuto: outcome ? { open: run.body.pr.open, outcome } : null });
    }
    const history = /^\/api\/history\/[^/]+\/([^/]+)$/.exec(url);
    if (history) {
      const run = db.get(history[1] as string);
      if (!run) return answer(404, { error: 'not found' });
      const mergeBack = run.mergedBack ? { merged: true } : run.notMerged ? { merged: false, ...run.notMerged } : null;
      return answer(200, {
        state: {
          branch: { source: run.body.sourceBranch, feature: run.feature, mergeBack },
        },
      });
    }
    answer(404, { error: `no route ${key}` });
  }

  return fake;
}
export type FakeWorca = ReturnType<typeof createFakeWorca>;
