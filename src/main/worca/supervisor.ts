/**
 * Finds the worca server, or starts one. PPM uses the same worca home as your own CLI, so its runs also show up in
 * worca's page, and a server that is already running is simply used.
 *
 * A server PPM starts outlives PPM: runs go on while the window is closed. `worca.keepRunning` off stops it on quit.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { WorcaStatus } from '../../shared/api';
import { type RunResult, spawnCommand, type ToolRunner } from '../env/run';
import { compareVersions, findExecutable, parseVersion } from '../env/tools';
import type { Logger } from '../log';
import type { WorcaEndpoint } from './client';
import { HealthSchema, UiJsonSchema, WORCA_NAME } from './contract';

/** What docs/worca-contract.md was observed on. Another 1.x gets a warning; another major version starts no agents. */
export const SUPPORTED_WORCA = { min: '1.22.0', below: '1.23.0' } as const;
export const WORCA_PORT = 4317;
const PORT_TRIES = 10;

export type VersionSupport = 'ok' | 'untested' | 'unsupported';

export function versionSupport(version: string): VersionSupport {
  const v = parseVersion(version);
  if (!v) return 'untested';
  if (v.split('.')[0] !== SUPPORTED_WORCA.min.split('.')[0]) return 'unsupported';
  return compareVersions(v, SUPPORTED_WORCA.min) >= 0 && compareVersions(v, SUPPORTED_WORCA.below) < 0
    ? 'ok'
    : 'untested';
}

/** The OS home as worca sees it: its settings.json lives there whatever WORCA_HOME says. */
const osHome = (env: NodeJS.ProcessEnv): string => env.HOME || env.USERPROFILE || os.homedir();

/**
 * worca's own rule for its base folder: `$WORCA_HOME`, else `root` in `~/.worca-cc/settings.json`, else the OS home.
 * The data is in `<base>/.worca-cc`.
 */
export function worcaBase(env: NodeJS.ProcessEnv = process.env): string {
  if (env.WORCA_HOME?.trim()) return path.resolve(env.WORCA_HOME.trim());
  const home = osHome(env);
  try {
    const raw = fs.readFileSync(path.join(home, '.worca-cc', 'settings.json'), 'utf8');
    const { root } = JSON.parse(raw) as { root?: unknown };
    if (typeof root === 'string' && root.trim()) return path.resolve(root.trim());
  } catch {
    // No settings yet, or unreadable: worca falls back to the home folder as well.
  }
  return home;
}

/** The environment for every worca child: the base spelled out, so the CLI and the server cannot disagree on it. */
export const worcaEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => ({
  ...env,
  WORCA_HOME: worcaBase(env),
  NO_COLOR: '1',
});

/** The server cannot be used; `message` is for the user. */
export class WorcaUnavailable extends Error {
  readonly reason: NonNullable<WorcaStatus['problem']>;
  constructor(reason: NonNullable<WorcaStatus['problem']>, message: string) {
    super(message);
    this.name = 'WorcaUnavailable';
    this.reason = reason;
  }
}

type Health = { version: string; pid: number | null };

/** `silent`: something took the connection and said nothing in time. Null: no server there, or not worca. */
const getHealth = (host: string, port: number, timeoutMs: number): Promise<Health | 'silent' | null> =>
  new Promise((resolve) => {
    const req = http.get({ host, port, path: '/api/health', agent: false, timeout: timeoutMs }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        raw += c;
        // Some other program's page: no need to read all of it.
        if (raw.length > 100_000) req.destroy();
      });
      res.on('end', () => {
        try {
          const h = HealthSchema.parse(JSON.parse(raw));
          resolve(h.name === WORCA_NAME ? { version: h.version, pid: h.pid } : null);
        } catch {
          resolve(null);
        }
      });
      res.on('error', () => resolve(null));
    });
    req.on('timeout', () => {
      resolve('silent');
      req.destroy();
    });
    req.on('error', () => resolve(null));
    req.on('close', () => resolve(null));
  });

/** Signal 0 only asks. Not being allowed to signal a process also means that it exists. */
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

const portFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SupervisorOptions {
  /** Runs the worca CLI (with `worcaEnv`): --version, doctor, ui stop. */
  worca: ToolRunner;
  log: Logger;
  /** The server's own output. */
  logFile: string;
  env?: NodeJS.ProcessEnv;
  onChange?: (status: WorcaStatus) => void;
  port?: number;
  startTimeoutMs?: number;
  pollMs?: number;
  /** How long one health request may take. */
  healthMs?: number;
  /** How long a server that is running but does not answer gets, before the start is given up. */
  silentMs?: number;
  find?: () => string | null;
  platform?: NodeJS.Platform;
}

export type WorcaSupervisor = ReturnType<typeof createWorcaSupervisor>;

export function createWorcaSupervisor(options: SupervisorOptions) {
  const { log, env = process.env, port: firstPort = WORCA_PORT, startTimeoutMs = 60_000, pollMs = 300 } = options;
  const { healthMs = 3000, silentMs = 30_000 } = options;
  const platform = options.platform ?? process.platform;
  const find = options.find ?? (() => findExecutable('worca', { env }));
  const home = () => path.join(worcaBase(env), '.worca-cc');

  let endpoint: WorcaEndpoint | null = null;
  let startedPort: number | null = null;
  let starting: Promise<WorcaEndpoint> | null = null;
  /** The port of the server ui.json names, when its process is alive but it does not answer. */
  let silentPort: number | null = null;
  let status: WorcaStatus = {
    state: 'offline',
    origin: null,
    port: null,
    home: home(),
    version: null,
    support: null,
    supported: `${SUPPORTED_WORCA.min} – <${SUPPORTED_WORCA.below}`,
    problem: null,
    message: null,
  };

  const set = (patch: Partial<WorcaStatus>) => {
    const next = { ...status, home: home(), ...patch };
    if (JSON.stringify(next) === JSON.stringify(status)) return;
    status = next;
    options.onChange?.(status);
  };

  /** Read ui.json, then ask the server itself: the file is only a hint and may be left over. */
  async function attach(timeoutMs = healthMs): Promise<WorcaEndpoint | null> {
    let ui: { host: string; port: number; token: string; pid: number | null } | null = null;
    try {
      ui = UiJsonSchema.parse(JSON.parse(fs.readFileSync(path.join(home(), 'ui.json'), 'utf8')));
    } catch {
      // No server, or it is just writing the file.
    }
    const health = ui ? await getHealth(ui.host, ui.port, timeoutMs) : null;
    silentPort = ui && health === 'silent' && (ui.pid === null || isAlive(ui.pid)) ? ui.port : null;
    if (!ui || !health || health === 'silent') {
      endpoint = null;
      if (!starting && status.state !== 'offline') {
        log.info('worca is offline');
        set({ state: 'offline', port: null });
      }
      return null;
    }
    const support = versionSupport(health.version);
    if (!endpoint || endpoint.token !== ui.token) {
      log.info('worca is online', { port: ui.port, version: health.version, support });
    }
    endpoint = { host: ui.host, port: ui.port, token: ui.token, version: health.version };
    set({
      state: 'online',
      origin: startedPort === ui.port ? 'started' : 'attached',
      port: ui.port,
      version: health.version,
      support,
      problem: support === 'unsupported' ? 'UNSUPPORTED_VERSION' : null,
      message: null,
    });
    return endpoint;
  }

  const fail = (reason: NonNullable<WorcaStatus['problem']>, message: string): never => {
    log.warn(`worca could not be started: ${message}`);
    set({ state: 'offline', port: null, problem: reason, message });
    throw new WorcaUnavailable(reason, message);
  };

  /** What the server's log says went wrong, for the message when it does not come up. */
  const lastLogLine = (): string => {
    try {
      const lines = fs.readFileSync(options.logFile, 'utf8').trim().split(/\r?\n/);
      // A crash ends with a stack and Node's version; the line that names the error is further up.
      const last = lines.slice(-30).findLast((l) => /error|in use|failed/i.test(l)) ?? lines.at(-1);
      return last?.trim().slice(0, 300) ?? '';
    } catch {
      return '';
    }
  };

  /** Wait for a server that is only slow. A second one on the same data would take its place in ui.json. */
  async function waitForSilent(): Promise<WorcaEndpoint | null> {
    const deadline = Date.now() + silentMs;
    while (silentPort !== null) {
      const port = silentPort;
      const left = deadline - Date.now();
      if (left <= 0) {
        return fail('START_FAILED', `worca is running on port ${port} but does not answer. Restart it, then try again`);
      }
      log.info('worca is running but slow to answer; waiting', { port });
      await sleep(Math.min(pollMs, left));
      const ep = await attach(Math.max(healthMs, left));
      if (ep) return ep;
    }
    return null;
  }

  async function start(): Promise<WorcaEndpoint> {
    const slow = await waitForSilent();
    if (slow) return slow;
    const file = find();
    if (!file) return fail('NOT_INSTALLED', 'worca was not found on PATH');
    let port = firstPort;
    while (!(await portFree(port))) {
      if (port >= firstPort + PORT_TRIES - 1) {
        return fail('NO_PORT', `ports ${firstPort} to ${port} are all in use`);
      }
      port++;
    }
    if (port !== firstPort) log.warn(`port ${firstPort} is in use by another program; starting worca on ${port}`);
    set({ state: 'starting', port, problem: null, message: null });

    fs.mkdirSync(path.dirname(options.logFile), { recursive: true });
    const out = fs.openSync(options.logFile, 'a');
    // On Windows a detached process has no console, so the server worca starts under it opens a terminal window on
    // the user's screen. A hidden one shows nothing, and the server still outlives PPM: only cmd.exe itself is tied
    // to our process, not what the shim starts under it.
    const { command, args, windowsVerbatimArguments } = spawnCommand(
      file,
      ['ui', 'start', '--port', String(port)],
      platform,
      env,
    );
    let child: ChildProcess;
    try {
      child = spawn(command, args, {
        env: worcaEnv(env),
        cwd: worcaBase(env),
        detached: platform !== 'win32',
        windowsHide: true,
        windowsVerbatimArguments,
        stdio: ['ignore', out, out],
      });
    } finally {
      fs.closeSync(out);
    }
    let exited: string | null = null;
    child.on('error', (e) => {
      exited = e.message;
    });
    child.on('exit', (code) => {
      exited = `it exited with code ${code}`;
    });
    child.unref();
    log.info('starting worca', { port, home: home(), pid: child.pid });

    startedPort = port;
    const deadline = Date.now() + startTimeoutMs;
    while (Date.now() < deadline) {
      await sleep(pollMs);
      const ep = await attach();
      if (ep) return ep;
      if (exited !== null) break;
    }
    startedPort = null;
    const why = exited ?? `no answer after ${Math.round(startTimeoutMs / 1000)} s`;
    const last = lastLogLine();
    return fail('START_FAILED', `worca did not start: ${why}${last ? ` (${last})` : ''}`);
  }

  return {
    status: () => status,
    endpoint: () => endpoint,
    attach: () => attach(),

    /** The running server, started if there is none. Throws WorcaUnavailable. */
    async ensure(): Promise<WorcaEndpoint> {
      let ep = await attach();
      if (!ep) {
        starting ??= start().finally(() => {
          starting = null;
        });
        ep = await starting;
      }
      if (versionSupport(ep.version) === 'unsupported') {
        throw new WorcaUnavailable(
          'UNSUPPORTED_VERSION',
          `worca ${ep.version} is not supported (PPM needs ${SUPPORTED_WORCA.min} or a later 1.x)`,
        );
      }
      return ep;
    },

    /** `worca doctor`, as text for Settings. It exits non-zero when it finds a problem, which is an answer too. */
    async doctor(): Promise<{ ok: boolean; output: string }> {
      const r: RunResult = await options.worca(['doctor'], { timeoutMs: 60_000 });
      return { ok: r.code === 0, output: `${r.stdout}\n${r.stderr}`.trim().slice(0, 20_000) };
    },

    /** Stop the server if PPM started it; one that was already running is not ours to stop. */
    async stopIfStarted(): Promise<void> {
      if (startedPort === null) return;
      await options.worca(['ui', 'stop', '--port', String(startedPort)], { timeoutMs: 20_000 });
      startedPort = null;
    },
  };
}
