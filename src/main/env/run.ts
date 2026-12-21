/**
 * Run git, gh and worca as child processes: always an argument array, never a shell string. Windows can only start
 * .cmd/.bat shims (npm's `worca.cmd`) through cmd.exe, so those get one quoted command line, and an argument cmd.exe
 * would still interpret even inside quotes (`"`, `%`, a line break) is refused instead of escaped.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import type { ToolName } from '../../shared/api';
import { findExecutable } from './tools';

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Kill the child after this long. Default 60 s; 0 means no limit (a clone). */
  timeoutMs?: number;
  /** Called with every chunk of stdout / stderr as it arrives (clone progress). */
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  /** Kills the child when aborted; the run then rejects with RunAborted. */
  signal?: AbortSignal;
  platform?: NodeJS.Platform;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** The tool is not on PATH. */
export class ToolMissing extends Error {
  readonly tool: string;
  constructor(tool: string) {
    super(`${tool} was not found on PATH`);
    this.name = 'ToolMissing';
    this.tool = tool;
  }
}

export class RunAborted extends Error {
  constructor(what: string) {
    super(`${what} was cancelled`);
    this.name = 'RunAborted';
  }
}

const CMD_UNSAFE = /["%\r\n]/;

/** The command line cmd.exe gets for a .cmd shim: `""C:\path\worca.cmd" "arg 1" "arg2""`. */
export function cmdLine(file: string, args: readonly string[]): string {
  for (const a of [file, ...args]) {
    if (CMD_UNSAFE.test(a)) throw new Error(`argument not allowed for a .cmd tool: ${JSON.stringify(a)}`);
  }
  return `""${file}" ${args.map((a) => `"${a}"`).join(' ')}"`;
}

/** How to spawn `file args`: directly, or through cmd.exe for a Windows shim. */
export function spawnCommand(
  file: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
) {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(file)) {
    return {
      command: env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', cmdLine(file, args)],
      windowsVerbatimArguments: true,
    };
  }
  return { command: file, args: [...args], windowsVerbatimArguments: false };
}

/** Run `file` with `args` and collect its output. Resolves with any exit code; rejects only if it could not run. */
export function runFile(file: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  const { platform = process.platform, env = process.env, timeoutMs = 60_000 } = options;
  const { command, args: argv, windowsVerbatimArguments } = spawnCommand(file, args, platform, env);
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new RunAborted(`${file} ${args[0] ?? ''}`.trim()));
      return;
    }
    let child: ChildProcess;
    try {
      child = spawn(command, argv, {
        cwd: options.cwd,
        env,
        windowsHide: true,
        windowsVerbatimArguments,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      reject(e);
      return;
    }
    let stdout = '';
    let stderr = '';
    let aborted = false;
    let timedOut = false;
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
      options.onStdout?.(chunk);
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
      options.onStderr?.(chunk);
    });
    const kill = () => {
      // On Windows a cmd.exe shim has its own children: taskkill /t takes the whole tree.
      if (platform === 'win32' && child.pid !== undefined) {
        spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
      } else child.kill('SIGTERM');
    };
    const onAbort = () => {
      aborted = true;
      kill();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            kill();
          }, timeoutMs)
        : null;
    child.on('error', (e) => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      reject(e);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (aborted) reject(new RunAborted(`${file} ${args[0] ?? ''}`.trim()));
      else if (timedOut) reject(new Error(`${file} ${args.join(' ')} timed out after ${timeoutMs} ms`));
      else resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export type ToolRunner = (args: readonly string[], options?: RunOptions) => Promise<RunResult>;

/** A runner for one tool, looked up on PATH at each call (the PATH fix may land after startup). */
export function toolRunner(
  name: Extract<ToolName, 'git' | 'gh' | 'worca'> | 'ssh',
  find: (name: string) => string | null = (n) => findExecutable(n),
): ToolRunner {
  return (args, options) => {
    const file = find(name);
    if (!file) return Promise.reject(new ToolMissing(name));
    return runFile(file, args, options);
  };
}

/** The first non-empty line of a tool's error output, for messages. */
export const firstLine = (r: RunResult): string =>
  (r.stderr.trim() || r.stdout.trim()).split(/\r?\n/)[0]?.trim() || `exit code ${r.code}`;
