import { execFile } from 'node:child_process';
import path from 'node:path';

const MARK = '__PPM_PATH__';

/**
 * Merge PATH lists: entries of `first` win, then the entries of `second` that are not already there. Empty entries
 * are dropped (an empty PATH entry means "current directory", which an app must never search).
 */
export function mergePath(first: string, second: string, delimiter: string = path.delimiter): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of [...first.split(delimiter), ...second.split(delimiter)]) {
    const e = entry.trim();
    if (e && !seen.has(e)) {
      seen.add(e);
      out.push(e);
    }
  }
  return out.join(delimiter);
}

/** Pull the PATH out of a login shell's output. Interactive shells may print banners around it, hence the markers. */
export function extractMarkedPath(stdout: string): string | null {
  const start = stdout.indexOf(MARK);
  const end = stdout.lastIndexOf(MARK);
  if (start === -1 || end <= start) return null;
  const value = stdout.slice(start + MARK.length, end).trim();
  return value || null;
}

export interface ShellPathOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Injected in tests. Resolves with the shell's stdout. */
  run?: (shell: string, args: string[], timeoutMs: number) => Promise<string>;
}

export type ShellPathResult =
  | { status: 'skipped'; reason: string }
  | { status: 'merged'; shell: string; added: number }
  | { status: 'failed'; shell: string; reason: string };

const runShell = (shell: string, args: string[], timeoutMs: number) =>
  new Promise<string>((resolve, reject) => {
    execFile(
      shell,
      args,
      { timeout: timeoutMs, encoding: 'utf8', env: { ...process.env, DISABLE_AUTO_UPDATE: 'true' } },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });

/**
 * An app started from Finder, the Dock or a desktop launcher gets a minimal PATH, so `spawn('worca')` fails with
 * ENOENT although it works from a terminal. Ask the user's login shell for its PATH once and merge it into
 * `env.PATH`. Does nothing on Windows, where GUI apps get the full user PATH.
 *
 * Run this before anything spawns a process.
 */
export async function loadShellPath(options: ShellPathOptions = {}): Promise<ShellPathResult> {
  const { platform = process.platform, env = process.env, timeoutMs = 3000, run = runShell } = options;
  if (platform === 'win32') return { status: 'skipped', reason: 'windows' };

  const shell = env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
  try {
    const stdout = await run(shell, ['-ilc', `printf '%s%s%s' '${MARK}' "$PATH" '${MARK}'`], timeoutMs);
    const shellPath = extractMarkedPath(stdout);
    if (!shellPath) return { status: 'failed', shell, reason: 'no PATH in shell output' };
    const before = (env.PATH ?? '').split(':').filter(Boolean).length;
    env.PATH = mergePath(shellPath, env.PATH ?? '', ':');
    return { status: 'merged', shell, added: env.PATH.split(':').length - before };
  } catch (e) {
    return { status: 'failed', shell, reason: e instanceof Error ? e.message : String(e) };
  }
}
