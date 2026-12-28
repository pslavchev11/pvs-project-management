/**
 * worca's HTTP API, as PPM uses it. Main process only: worca refuses any Origin that is not its own page, so no
 * request here ever carries one. The token comes from ui.json and changes on every server boot, so the endpoint is
 * asked for on each call instead of being kept.
 */
import http from 'node:http';
import type { z } from 'zod';
import {
  HistoryDetailSchema,
  type PrAuto,
  PrAutoSchema,
  PushedSchema,
  parseContract,
  ResumedSchema,
  RunStartedSchema,
} from './contract';

export interface WorcaEndpoint {
  host: string;
  port: number;
  token: string;
  version: string;
}

/** worca answered, and the answer is no. */
export class WorcaRefused extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(status: number, code: string | null, message: string) {
    super(message);
    this.name = 'WorcaRefused';
    this.status = status;
    this.code = code;
  }
}

/**
 * No usable answer: offline, timed out, or the connection dropped. `sent` says whether worca may have acted on the
 * request anyway; only a refused connection proves it did not.
 */
export class WorcaUnreachable extends Error {
  readonly sent: boolean;
  constructor(message: string, sent: boolean) {
    super(message);
    this.name = 'WorcaUnreachable';
    this.sent = sent;
  }
}

export interface StartRunBody {
  projectDir: string;
  promptMarkdown: string;
  title: string;
  workflowId: string;
  humanInLoop: boolean;
  tags: string[];
  pr: { open: 'draft' | 'ready' | 'none' };
  syncBeforeStart: boolean;
  /** Left out for a run on the PR's own branch: there a diverged branch is for a person to sort out. */
  syncPolicy?: 'origin';
  sourceBranch?: string;
  sameAsSource?: boolean;
  mock: boolean;
}

interface Raw {
  status: number;
  body: unknown;
}

function send(ep: WorcaEndpoint, method: string, path: string, body: unknown, timeoutMs: number): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    let connected = false;
    const req = http.request(
      {
        host: ep.host,
        port: ep.port,
        method,
        path,
        agent: false,
        headers: {
          'x-worca-ui-token': ep.token,
          accept: 'application/json',
          ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('error', (e) => reject(new WorcaUnreachable(e.message, true)));
        res.on('aborted', () => reject(new WorcaUnreachable('worca closed the connection', true)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            parsed = { error: raw.slice(0, 300) };
          }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.on('socket', (s) => s.once('connect', () => (connected = true)));
    const timer = setTimeout(() => req.destroy(new Error(`no answer after ${timeoutMs} ms`)), timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('error', (e) => reject(new WorcaUnreachable(e.message, connected)));
    req.end(payload ?? undefined);
  });
}

const field = (body: unknown, name: string): string | null => {
  const v = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : null;
  return typeof v === 'string' && v ? v : null;
};

export interface MergeBack {
  merged: boolean;
  kind: string | null;
  reason: string | null;
}

export type WorcaClient = ReturnType<typeof createWorcaClient>;

export function createWorcaClient(deps: {
  /** The running server, or null when there is none. */
  endpoint: () => WorcaEndpoint | null;
  timeoutMs?: number;
  /** Starting a run fetches the source branch first, which can take a while. */
  startTimeoutMs?: number;
}) {
  const { timeoutMs = 15_000, startTimeoutMs = 60_000 } = deps;

  async function call<T extends z.ZodType>(
    what: string,
    schema: T | null,
    method: string,
    path: string,
    body?: unknown,
    timeout = timeoutMs,
  ): Promise<z.infer<T>> {
    const ep = deps.endpoint();
    if (!ep) throw new WorcaUnreachable('worca is not running', false);
    const r = await send(ep, method, path, body, timeout);
    if (r.status < 200 || r.status > 299) {
      const message = field(r.body, 'error') ?? field(r.body, 'message') ?? `worca answered ${r.status}`;
      throw new WorcaRefused(r.status, field(r.body, 'code'), message);
    }
    return (schema ? parseContract(what, schema, r.body) : r.body) as z.infer<T>;
  }
  const id = encodeURIComponent;

  return {
    /** Never call this twice for one attempt: an unanswered start may still have started a run. */
    startRun: (body: StartRunBody) =>
      call('answer to a start', RunStartedSchema, 'POST', '/api/run', body, startTimeoutMs),
    resume: (pipelineId: string, mock: boolean) =>
      call('answer to a resume', ResumedSchema, 'POST', '/api/resume', { pipelineId, mock }, startTimeoutMs),
    answer: (runId: string, questionId: string, answers: { id: string; choice: string }[]): Promise<unknown> =>
      call('answer', null, 'POST', '/api/answer', { runId, id: questionId, payload: { answers } }),
    /** Works for a live run and for a paused one. */
    stop: (pipelineId: string): Promise<unknown> => call('stop', null, 'POST', '/api/stop', { pipelineId }, 30_000),
    /** Only for a run whose pipeline id is not known yet. */
    stopLive: (runId: string): Promise<unknown> => call('stop', null, 'POST', '/api/stop', { runId }, 30_000),

    /** What became of the PR worca opens after a run; null when worca has no record of one. */
    async prAuto(pipelineId: string): Promise<PrAuto['prAuto']> {
      try {
        const r = await call('pull request record', PrAutoSchema, 'GET', `/api/pipelines/${id(pipelineId)}/pr-auto`);
        return r.prAuto;
      } catch (e) {
        if (e instanceof WorcaRefused && e.status === 404) return null;
        throw e;
      }
    },
    /** Whether a same-branch run's work has landed on its source branch; null until worca has tried, just after `done`. */
    async mergedBack(projectKey: string, pipelineId: string): Promise<MergeBack | null> {
      const path = `/api/history/${id(projectKey)}/${id(pipelineId)}`;
      const r = await call('run record', HistoryDetailSchema, 'GET', path);
      const m = r.state.branch?.mergeBack;
      return m && typeof m.merged === 'boolean' ? { merged: m.merged, kind: m.kind, reason: m.reason } : null;
    },
    /** Push a same-branch run's source branch. Never forces. */
    push: (projectDir: string, pipelineId: string) =>
      call('answer to a push', PushedSchema, 'POST', '/api/push', { projectDir, id: pipelineId }, 90_000),
  };
}
