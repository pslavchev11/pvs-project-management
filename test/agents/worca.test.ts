/** The worca client, socket and contract, against the recorded fixtures and the fake server. */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../src/main/log';
import { createWorcaCli } from '../../src/main/worca/cli';
import { createWorcaClient, type StartRunBody, WorcaRefused, WorcaUnreachable } from '../../src/main/worca/client';
import {
  ContractError,
  type Frame,
  HealthSchema,
  HistoryDetailSchema,
  ListedRunSchema,
  PrAutoSchema,
  parseFrame,
  toIso,
  UiJsonSchema,
} from '../../src/main/worca/contract';
import { createWorcaSocket, type WorcaSocket } from '../../src/main/worca/socket';
import { createFakeWorca, type FakeWorca } from '../fake-worca/server';

const FIXTURES = path.resolve(import.meta.dirname, '../fixtures/worca');
const read = (f: string) => fs.readFileSync(path.join(FIXTURES, f), 'utf8');
const quiet: Logger = { file: '', debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

describe('contract, against the recorded fixtures', () => {
  for (const file of fs.readdirSync(FIXTURES).filter((f) => f.endsWith('.ndjson'))) {
    it(`${file}: every frame PPM uses parses`, () => {
      const seen = new Set<string>();
      for (const line of read(file).trim().split(/\r?\n/)) {
        const frame = parseFrame(JSON.parse(line));
        if (frame) seen.add(frame.type);
      }
      expect([...seen]).toEqual(expect.arrayContaining(['state', 'exec', 'done']));
    });
  }

  it('ui.json, health, the CLI list, the PR record and the merge-back record parse', () => {
    const health = JSON.parse(read('01-health.json')) as Record<string, { body?: unknown }>;
    const values = JSON.stringify(health);
    expect(values).toContain('@worca/app');
    const find = (v: unknown, test: (o: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
      if (typeof v !== 'object' || v === null) return null;
      if (test(v as Record<string, unknown>)) return v as Record<string, unknown>;
      for (const x of Object.values(v)) {
        const hit = find(x, test);
        if (hit) return hit;
      }
      return null;
    };
    HealthSchema.parse(find(health, (o) => o.name === '@worca/app'));
    UiJsonSchema.parse(find(health, (o) => typeof o.token === 'string'));
    const cli = JSON.parse(read('08-cli-runs.json')) as { byTag: { json: unknown[] } };
    const listed = ListedRunSchema.array().parse(cli.byTag.json);
    expect(listed.map((r) => r.status)).toEqual(expect.arrayContaining(['done', 'error']));
    const history = JSON.parse(read('07-history.json'));
    expect(PrAutoSchema.parse((history as { prAuto: { body: unknown } }).prAuto.body).prAuto?.outcome?.status).toBe(
      'skipped',
    );
    HistoryDetailSchema.parse(find(history, (o) => typeof o.state === 'object' && o.state !== null));
  });

  it('a frame without a required field is a ContractError; frames PPM does not use are null', () => {
    expect(() => parseFrame({ type: 'state', runId: 'x' })).toThrow(ContractError);
    expect(parseFrame({ type: 'token', runId: 'x', text: 'hi' })).toBeNull();
    expect(parseFrame({ type: 'done', genId: 'g' })).toBeNull();
    expect(parseFrame('nope')).toBeNull();
  });

  it('a question of a kind PPM cannot answer still parses, whatever its own shape', () => {
    expect(parseFrame({ type: 'question', runId: 'r', id: 'q', kind: 'plan', questions: 'odd' })).toMatchObject({
      kind: 'plan',
      questions: null,
    });
  });

  it('reset times come as ISO text or milliseconds', () => {
    expect(toIso('2026-12-25T10:00:00Z')).toBe('2026-12-25T10:00:00.000Z');
    expect(toIso(0)).toBe('1970-01-01T00:00:00.000Z');
    expect(toIso('soon')).toBeNull();
  });
});

const body: StartRunBody = {
  projectDir: 'C:/repo',
  promptMarkdown: '# x',
  title: '[TRV-1] x',
  workflowId: 'wf_default',
  humanInLoop: true,
  tags: ['ppm-ticket:TRV-1'],
  pr: { open: 'ready' },
  syncBeforeStart: true,
  syncPolicy: 'origin',
  mock: true,
};

describe('client and socket, against the fake server', () => {
  let fake: FakeWorca;
  let socket: WorcaSocket | null = null;
  beforeEach(async () => {
    fake = createFakeWorca();
    await fake.start();
  });
  afterEach(async () => {
    socket?.stop();
    socket = null;
    await fake.stop({ crash: true });
  });
  const client = (options = {}) => createWorcaClient({ endpoint: fake.endpoint, ...options });

  it('sends the token and never an Origin', async () => {
    const { runId } = await client().startRun(body);
    expect(runId).toBe(fake.lastRun().runId);
    expect(fake.calls[0]?.headers['x-worca-ui-token']).toBe(fake.endpoint()?.token);
    expect(fake.calls[0]?.headers.origin).toBeUndefined();
  });

  it('a refusal keeps worca’s status, code and message', async () => {
    fake.refuseRun = { status: 409, body: { error: 'claude is not signed in', code: 'engine-refused' } };
    const e = await client()
      .startRun(body)
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(WorcaRefused);
    expect(e).toMatchObject({ status: 409, code: 'engine-refused', message: 'claude is not signed in' });
  });

  it('knows whether an unanswered request may have reached worca', async () => {
    fake.dropRunAnswer = true;
    await expect(client().startRun(body)).rejects.toMatchObject({ name: 'WorcaUnreachable', sent: true });
    // A port nobody listens on: certainly not sent.
    const port = await new Promise<number>((resolve) => {
      const s = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (s.address() as net.AddressInfo).port;
        s.close(() => resolve(p));
      });
    });
    const dead = createWorcaClient({ endpoint: () => ({ host: '127.0.0.1', port, token: 't', version: '1.22.0' }) });
    await expect(dead.startRun(body)).rejects.toMatchObject({ name: 'WorcaUnreachable', sent: false });
    await expect(createWorcaClient({ endpoint: () => null }).startRun(body)).rejects.toBeInstanceOf(WorcaUnreachable);
  });

  it('delivers hello and typed frames, drops token and log, and reconnects to a new boot with its new token', async () => {
    const frames: Frame[] = [];
    let closed = 0;
    socket = createWorcaSocket({
      endpoint: async () => fake.endpoint(),
      onFrame: (f) => frames.push(f),
      onClose: () => closed++,
      log: quiet,
      minDelayMs: 10,
      maxDelayMs: 20,
    });
    socket.start();
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    expect(frames[0]).toMatchObject({ type: 'hello', bootId: fake.bootId(), runs: [] });

    fake.send({ type: 'token', runId: 'x', text: 'a' });
    fake.send({ type: 'state', runId: 'x', broken: true });
    fake.send({ type: 'title', runId: 'x', title: 'later' });
    await vi.waitFor(() => expect(frames.at(-1)?.type).toBe('title'));
    expect(frames).toHaveLength(2);

    const old = fake.bootId();
    await fake.stop();
    await vi.waitFor(() => expect(closed).toBe(1));
    expect(socket.isOpen()).toBe(false);
    await fake.start();
    await vi.waitFor(() => expect(frames.at(-1)?.type).toBe('hello'));
    expect((frames.at(-1) as { bootId: string }).bootId).not.toBe(old);
  });
});

describe('cli', () => {
  it('runsByTag asks for every PPM run by the bare tag key and parses the list', async () => {
    const cli08 = JSON.parse(read('08-cli-runs.json')) as { byTag: { json: unknown } };
    const seen: string[][] = [];
    const cli = createWorcaCli(async (args) => {
      seen.push([...args]);
      return { code: 0, stdout: JSON.stringify(cli08.byTag.json), stderr: '' };
    });
    const runs = await cli.runsByTag();
    expect(seen).toEqual([['runs', '--tag', 'ppm-ticket', '--json']]);
    expect(runs[0]?.tags).toEqual(['ppm-ticket:tst-1']);
  });

  it('a failing or unreadable answer is an error, not an empty list', async () => {
    await expect(createWorcaCli(async () => ({ code: 1, stdout: '', stderr: 'locked' })).runsByTag()).rejects.toThrow(
      'locked',
    );
    await expect(createWorcaCli(async () => ({ code: 0, stdout: 'hm', stderr: '' })).runsByTag()).rejects.toThrow();
  });
});
