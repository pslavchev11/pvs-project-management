/**
 * git and gh, as PPM uses them on a system's folder. A folder PPM did not clone is only read (`origin`, `HEAD`):
 * nothing here pulls, checks out, resets or writes in it. worca works in its own worktrees.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { CloneProgress } from '../../shared/api';
import { githubFullNameFromUrl, isGitHubSshHost, sshRemote } from '../../shared/systems';
import { firstLine, type ToolRunner } from '../env/run';

/** The folder's `origin` URL, or null when it has none (or is not a repo). */
export async function originUrl(git: ToolRunner, dir: string): Promise<string | null> {
  const r = await git(['-C', dir, 'remote', 'get-url', 'origin'], { timeoutMs: 15_000 });
  return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

/** The real host name behind an SSH host alias, or null when it can't be told. */
export type SshHostResolver = (alias: string) => Promise<string | null>;

/** `ssh -G <alias>` prints the resolved config without connecting; its `hostname` line is the real host. Cached. */
export function createSshHostResolver(ssh: ToolRunner): SshHostResolver {
  const cache = new Map<string, Promise<string | null>>();
  return (alias) => {
    // An alias is a bare name; anything else (an option, a path) is never passed to ssh.
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(alias)) return Promise.resolve(null);
    let hit = cache.get(alias);
    if (!hit) {
      hit = ssh(['-G', alias], { timeoutMs: 5_000 })
        .then((r) => (r.code === 0 ? (/^hostname\s+(\S+)/im.exec(r.stdout)?.[1] ?? null) : null))
        .catch(() => null);
      cache.set(alias, hit);
    }
    return hit;
  };
}

/**
 * `owner/repo` (lower case) that the folder's origin points at on github.com, or null. With `sshHost`, an SSH host
 * alias (`git@github-work:o/r`, common with two accounts) counts when ~/.ssh/config maps it to github.com.
 */
export async function originFullName(git: ToolRunner, dir: string, sshHost?: SshHostResolver): Promise<string | null> {
  const url = await originUrl(git, dir);
  if (!url) return null;
  const direct = githubFullNameFromUrl(url);
  if (direct || !sshHost) return direct;
  const remote = sshRemote(url);
  if (!remote || isGitHubSshHost(remote.host)) return null;
  const host = await sshHost(remote.host);
  return host && isGitHubSshHost(host) ? remote.fullName : null;
}

/** False for an empty repo: `git rev-parse --verify HEAD` fails when there is no commit. */
export async function hasCommits(git: ToolRunner, dir: string): Promise<boolean> {
  const r = await git(['-C', dir, 'rev-parse', '--verify', '--quiet', 'HEAD'], { timeoutMs: 15_000 });
  return r.code === 0;
}

/** The top of the work tree `dir` is in, or null when it is in none. */
export async function workTreeRoot(git: ToolRunner, dir: string): Promise<string | null> {
  const r = await git(['-C', dir, 'rev-parse', '--show-toplevel'], { timeoutMs: 15_000 });
  return r.code === 0 && r.stdout.trim() ? path.resolve(r.stdout.trim()) : null;
}

/** The deepest folder of `p` that exists (git -C needs one). */
export function nearestExisting(p: string, exists: (p: string) => boolean = fs.existsSync): string {
  let dir = path.resolve(p);
  while (!exists(dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) return dir;
    dir = parent;
  }
  return dir;
}

/**
 * Whether `dir` (or, if it does not exist yet, its nearest existing parent) is inside a git work tree. worca refuses
 * to register a folder nested in another repository (NESTED_IN_REPO), so the repos root must not be in one.
 */
export async function insideWorkTree(git: ToolRunner, dir: string): Promise<boolean> {
  const r = await git(['-C', nearestExisting(dir), 'rev-parse', '--is-inside-work-tree'], { timeoutMs: 15_000 });
  return r.code === 0 && r.stdout.trim() === 'true';
}

/** The folder itself, not a link to it: git always names the real one (on macOS /var is a link to /private/var). */
const realPath = (p: string): string => {
  const full = path.resolve(p);
  try {
    return fs.realpathSync.native(full);
  } catch {
    // It does not exist (yet).
    return full;
  }
};

/** Same folder? Case-insensitive on Windows and macOS (their default file systems), ignoring trailing separators and links. */
export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const norm = (p: string) => {
    const r = realPath(p).replace(/[\\/]+$/, '');
    return platform === 'win32' || platform === 'darwin' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

/** The last `Phase:  42%` in git's progress output (it rewrites the line with `\r`). */
export function parseCloneProgress(text: string): CloneProgress | null {
  let found: CloneProgress | null = null;
  for (const line of text.split(/[\r\n]+/)) {
    const m = /(?:remote: )?([A-Z][A-Za-z ]+?):\s+(\d{1,3})%/.exec(line);
    if (m) found = { phase: m[1] as string, percent: Math.min(100, Number(m[2])) };
  }
  return found;
}

export class CommandFailed extends Error {
  constructor(what: string, detail: string) {
    super(`${what} failed: ${detail}`);
    this.name = 'CommandFailed';
  }
}

/**
 * `gh repo clone owner/repo <dest> -- --progress`: private repos use gh's own credentials. No time limit (a big
 * repo takes a while); cancel with `signal`. The caller deletes a partial folder.
 */
export async function cloneRepo(
  gh: ToolRunner,
  fullName: string,
  dest: string,
  options: { onProgress?: (p: CloneProgress) => void; signal?: AbortSignal } = {},
): Promise<void> {
  let last = '';
  const r = await gh(['repo', 'clone', fullName, dest, '--', '--progress'], {
    timeoutMs: 0,
    ...(options.signal ? { signal: options.signal } : {}),
    onStderr: (chunk) => {
      const p = parseCloneProgress(chunk);
      const key = p ? `${p.phase}:${p.percent}` : '';
      if (p && key !== last) {
        last = key;
        options.onProgress?.(p);
      }
    },
  });
  if (r.code !== 0) throw new CommandFailed(`cloning ${fullName}`, firstLine(r));
}

/**
 * `gh repo set-default owner/repo` in the clone. A fork's clone gets an `upstream` remote, and `gh pr create` without
 * `--repo` would prefer it, opening the agent's PR against the parent. This pins gh to the fork itself.
 */
export async function setGhDefault(gh: ToolRunner, dir: string, fullName: string): Promise<void> {
  const r = await gh(['repo', 'set-default', fullName], { cwd: dir, timeoutMs: 30_000 });
  if (r.code !== 0) throw new CommandFailed(`gh repo set-default ${fullName}`, firstLine(r));
}

/** `gh auth setup-git`: makes git (worca's `git push` over https) use gh's credentials. */
export async function ghSetupGit(gh: ToolRunner): Promise<void> {
  const r = await gh(['auth', 'setup-git', '--hostname', 'github.com'], { timeoutMs: 30_000 });
  if (r.code !== 0) throw new CommandFailed('gh auth setup-git', firstLine(r));
}
