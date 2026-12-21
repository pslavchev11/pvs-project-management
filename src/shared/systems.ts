/**
 * Health of a system: whether an agent ticket can run on it, and if not, why. The codes are stable: the workflow
 * guard (shared/workflow/guards.ts) refuses Ready with the first one, and the UI translates them (refusal.guard.*).
 * Order matters: checkHealth reports them in this order, so the first reason is the one to fix first.
 */
export const HEALTH_CODES = [
  /** The repo is no longer in the GitHub list (deleted, access removed, or not a personal repo). Fix this first. */
  'REPO_GONE',
  /** No local copy yet. */
  'NOT_CLONED',
  /** The stored folder is gone. */
  'PATH_MISSING',
  /** The folder's origin is a different repo. */
  'ORIGIN_MISMATCH',
  /** No commits: `git rev-parse HEAD` fails. worca can't branch from nothing. */
  'EMPTY_REPO',
  /** The repo is archived. */
  'ARCHIVED',
  /** The token can read but not push: the agent could not open a PR. */
  'NO_PUSH',
  /** Not registered as a worca project. */
  'NOT_IN_WORCA',
  /** `gh auth status` fails, so worca can neither push nor open a PR. */
  'GH_NOT_AUTHED',
] as const;
export type HealthCode = (typeof HEALTH_CODES)[number];

export const isHealthCode = (v: unknown): v is HealthCode =>
  typeof v === 'string' && (HEALTH_CODES as readonly string[]).includes(v);

export interface Health {
  ready: boolean;
  reasons: HealthCode[];
  checkedAt: string;
}

export const CLONE_STATES = ['none', 'cloning', 'ready', 'error'] as const;
export type CloneState = (typeof CLONE_STATES)[number];

/** `https://github.com/o/r.git`, `git@github.com:o/r`, `ssh://git@github.com/o/r` → `o/r` (lower case); else null. */
export function githubFullNameFromUrl(url: string): string | null {
  const m =
    /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::\d+)?\/|git@github\.com:)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(
      url.trim(),
    );
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/**
 * An SSH remote on some other host name, `git@github-work:o/r` or `ssh://git@github-work/o/r`: the host (maybe an
 * alias in ~/.ssh/config) and `o/r` (lower case). Null for https and for anything that is not owner/repo.
 */
export function sshRemote(url: string): { host: string; fullName: string } | null {
  const m = /^(?:ssh:\/\/[^@/\s]+@([^/:\s]+)(?::\d+)?\/|[^@/\s]+@([^/:\s]+):)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(
    url.trim(),
  );
  if (!m) return null;
  const host = m[1] ?? m[2] ?? '';
  return { host, fullName: `${m[3]}/${m[4]}`.toLowerCase() };
}

/** The host names GitHub's SSH answers on. */
export const isGitHubSshHost = (host: string): boolean => ['github.com', 'ssh.github.com'].includes(host.toLowerCase());

/** A worca project name for a repo: `owner-repo`, worca's names being unique case-insensitively. */
export const worcaNameFor = (fullName: string): string => fullName.replace('/', '-');
