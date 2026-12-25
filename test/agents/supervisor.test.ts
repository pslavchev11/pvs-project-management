import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../src/main/log';
import { createWorcaSupervisor, versionSupport, worcaBase } from '../../src/main/worca/supervisor';
import type { WorcaStatus } from '../../src/shared/api';

const quiet: Logger = { file: '', debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

let dir: string;
let servers: http.Server[] = [];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm-sup-'));
});
afterEach(async () => {
  for (const s of servers) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
  servers = [];
  // Windows keeps a folder while a process that is just exiting still has it as its working folder.
  await vi.waitFor(() => fs.rmSync(dir, { recursive: true, force: true }), { timeout: 5000, interval: 100 });
});

const serve = async (body: unknown, port = 0): Promise<number> => {
  const s = http.createServer((_q, r) => r.end(JSON.stringify(body)));
  servers.push(s);
  await new Promise<void>((r) => s.listen(port, '127.0.0.1', r));
  return (s.address() as AddressInfo).port;
};
const uiJson = (port: number, pid = 1) => {
  fs.mkdirSync(path.join(dir, '.worca-cc'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.worca-cc', 'ui.json'),
    JSON.stringify({ pid, host: '127.0.0.1', port, token: 'tok', version: '1.22.0', startedAt: 'x' }),
  );
};

/** A program that behaves like `worca ui start --port N`: serves health and writes ui.json. */
function fakeWorcaBin(options: { fails?: boolean } = {}): string {
  const script = path.join(dir, 'worca.mjs');
  fs.writeFileSync(
    script,
    options.fails
      ? `console.error('the database is locked'); process.exit(3);`
      : `import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const port = Number(process.argv.at(-1));
const home = path.join(process.env.WORCA_HOME, '.worca-cc');
http.createServer((q, r) => { r.end(JSON.stringify({ name: '@worca/app', version: '1.22.0', pid: process.pid })); if (q.url === '/quit') process.exit(0); })
  .listen(port, '127.0.0.1', () => { fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'ui.json'), JSON.stringify({ pid: process.pid, host: '127.0.0.1', port, token: 'new', version: '1.22.0' })); });
setTimeout(() => process.exit(0), 20000);`,
  );
  if (process.platform === 'win32') {
    const cmd = path.join(dir, 'worca.cmd');
    fs.writeFileSync(cmd, `@"${process.execPath}" "${script}" %*\r\n`);
    return cmd;
  }
  const sh = path.join(dir, 'worca');
  fs.writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  return sh;
}

const make = (extra: Partial<Parameters<typeof createWorcaSupervisor>[0]> = {}) => {
  const seen: WorcaStatus[] = [];
  const sup = createWorcaSupervisor({
    worca: async () => ({ code: 0, stdout: '', stderr: '' }),
    log: quiet,
    logFile: path.join(dir, 'logs', 'worca.log'),
    env: { ...process.env, WORCA_HOME: dir },
    onChange: (s) => seen.push(s),
    pollMs: 50,
    startTimeoutMs: 15_000,
    find: () => null,
    ...extra,
  });
  return { sup, seen };
};

describe('worcaBase', () => {
  it('is WORCA_HOME, else the saved root, else the home folder', () => {
    expect(worcaBase({ WORCA_HOME: dir, HOME: 'x' })).toBe(path.resolve(dir));
    expect(worcaBase({ HOME: dir })).toBe(dir);
    fs.mkdirSync(path.join(dir, '.worca-cc'));
    const root = path.join(dir, 'elsewhere');
    fs.writeFileSync(path.join(dir, '.worca-cc', 'settings.json'), JSON.stringify({ root }));
    expect(worcaBase({ HOME: dir })).toBe(root);
    fs.writeFileSync(path.join(dir, '.worca-cc', 'settings.json'), '{broken');
    expect(worcaBase({ HOME: dir })).toBe(dir);
  });
});

describe('versionSupport', () => {
  it('knows the tested range, other 1.x versions, and other majors', () => {
    expect(['1.22.0', '1.22.9', '1.23.0', '1.21.4', '2.0.0', '0.9.0'].map(versionSupport)).toEqual([
      'ok',
      'ok',
      'untested',
      'untested',
      'unsupported',
      'unsupported',
    ]);
  });
});

describe('supervisor', () => {
  it('attaches to a running server named in ui.json, and notices when it is gone', async () => {
    const { sup, seen } = make();
    expect(await sup.attach()).toBeNull();
    uiJson(await serve({ name: '@worca/app', version: '1.22.3', pid: 1 }));
    expect(await sup.ensure()).toMatchObject({ token: 'tok', version: '1.22.3' });
    expect(sup.status()).toMatchObject({ state: 'online', origin: 'attached', support: 'ok' });
    const [server] = servers.splice(0);
    server?.closeAllConnections();
    await new Promise((r) => server?.close(r));
    expect(await sup.attach()).toBeNull();
    expect(sup.endpoint()).toBeNull();
    expect(seen.map((s) => s.state)).toEqual(['online', 'offline']);
  });

  it('a left-over ui.json whose port now belongs to another program is not worca', async () => {
    uiJson(await serve({ hello: 'I am something else' }));
    expect(await make().sup.attach()).toBeNull();
  });

  it('another major version is shown but starts no agents', async () => {
    uiJson(await serve({ name: '@worca/app', version: '2.0.0' }));
    const { sup } = make();
    await expect(sup.ensure()).rejects.toMatchObject({ reason: 'UNSUPPORTED_VERSION' });
    expect(sup.status()).toMatchObject({ state: 'online', support: 'unsupported', problem: 'UNSUPPORTED_VERSION' });
  });

  it('worca missing from PATH is a clear problem', async () => {
    const { sup } = make();
    await expect(sup.ensure()).rejects.toMatchObject({ reason: 'NOT_INSTALLED' });
    expect(sup.status()).toMatchObject({ state: 'offline', problem: 'NOT_INSTALLED' });
  });

  it('starts one server however many ask at once, on the next port when the first is taken', async () => {
    // Below the range the OS hands out, where the other test files' servers live.
    const taken = await serve({ not: 'worca' }, 41_000 + (process.pid % 4000));
    const { sup, seen } = make({ port: taken, find: () => bin });
    const bin = fakeWorcaBin();
    const [a, b] = await Promise.all([sup.ensure(), sup.ensure()]);
    try {
      expect(a).toEqual(b);
      expect(a.port).toBeGreaterThan(taken);
      expect(sup.status()).toMatchObject({ state: 'online', origin: 'started', port: a.port });
      expect(seen[0]?.state).toBe('starting');
    } finally {
      await fetch(`http://127.0.0.1:${a.port}/quit`).catch(() => {});
    }
  }, 20_000);

  it('a server that is only slow is waited for, never joined by a second one', async () => {
    let answers = false;
    const s = http.createServer((_q, r) => {
      if (answers) r.end(JSON.stringify({ name: '@worca/app', version: '1.22.0' }));
    });
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    uiJson((s.address() as AddressInfo).port, process.pid);
    let started = 0;
    const find = () => {
      started++;
      return null;
    };
    const { sup } = make({ healthMs: 60, silentMs: 400, find });
    await expect(sup.ensure()).rejects.toMatchObject({ reason: 'START_FAILED', message: /does not answer/ });
    const waiting = sup.ensure();
    answers = true;
    expect(await waiting).toMatchObject({ token: 'tok' });
    expect(started).toBe(0);
  });

  it('a server that dies at once fails with its own last words', async () => {
    const bin = fakeWorcaBin({ fails: true });
    const { sup } = make({ port: 45_317, find: () => bin });
    await expect(sup.ensure()).rejects.toThrow(/did not start: it exited with code 3 \(the database is locked\)/);
  }, 20_000);
});
