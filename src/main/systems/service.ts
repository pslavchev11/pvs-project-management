/**
 * Systems: your personal GitHub repos turned into places an agent ticket can run. Each needs a local copy, a worca
 * project and a health check saying whether worca can run there, and if not, why (shared/systems.ts HEALTH_CODES).
 *
 * Rules kept here:
 * - Only repos in the personal repo cache can become systems (organisation repos never get there).
 * - One local copy per GitHub repo: before cloning, look for a worca project whose `origin` is the same repo and
 *   reuse it. Two clones would be two unrelated worca projects with split run history.
 * - A reused folder is only read (origin, HEAD). PPM never pulls, checks out, resets or deletes it.
 * - The repos root must not be inside a git work tree (worca refuses nested repos: NESTED_IN_REPO).
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { CloneProgress, System } from '../../shared/api';
import { PpmFailure } from '../../shared/result';
import { HEALTH_CODES, type Health, type HealthCode, worcaNameFor } from '../../shared/systems';
import type { SettingsStore } from '../db/settings';
import { RunAborted, ToolMissing, type ToolRunner } from '../env/run';
import type { GitHubRepoRow, RepoCache } from '../github/repos';
import type { Logger } from '../log';
import type { SystemRow } from '../tickets/repo';
import type { WorcaCli, WorcaProject } from '../worca/cli';
import { WorcaFailed } from '../worca/cli';
import {
  cloneRepo,
  ghSetupGit,
  hasCommits,
  insideWorkTree,
  originFullName,
  samePath,
  setGhDefault,
  workTreeRoot,
} from './git';
import { toSystem } from './rows';

export const SETTING_REPOS_ROOT = 'systems.reposRoot';
export const SETTING_SETUP_GIT_DONE = 'github.setupGitDone';

export interface SystemChange {
  systemId: string;
  spaceId: string;
  progress: CloneProgress | null;
}

export interface SystemServiceDeps {
  db: DatabaseSync;
  repos: RepoCache;
  /** Fills in a fork's parent (a label). Personal repos only, like every GitHub call. */
  fetchRepo: (fullName: string) => Promise<{ parent?: { full_name: string } }>;
  git: ToolRunner;
  gh: ToolRunner;
  worca: WorcaCli;
  /** `gh auth status` succeeds (worca pushes and opens PRs through gh). */
  ghAuthOk: () => Promise<boolean>;
  settings: SettingsStore;
  /** `app.getPath('home')`; the default repos root is `<home>/PPM/repos`. */
  homeDir: string;
  log: Logger;
  onChanged?: (change: SystemChange) => void;
  now?: () => Date;
  newId?: () => string;
  platform?: NodeJS.Platform;
}

const validation = (code: string, message: string, extra: Record<string, string | number> = {}) =>
  new PpmFailure('VALIDATION', message, { code, ...extra });

const external = (e: unknown, what: string): PpmFailure => {
  if (e instanceof PpmFailure) return e;
  if (e instanceof ToolMissing) return new PpmFailure('EXTERNAL', `${e.tool} was not found on PATH`, { tool: e.tool });
  return new PpmFailure('EXTERNAL', `${what}: ${e instanceof Error ? e.message : String(e)}`);
};

export type SystemService = ReturnType<typeof createSystemService>;

export function createSystemService(deps: SystemServiceDeps) {
  const { db, repos, git, gh, worca, log } = deps;
  const now = () => (deps.now ?? (() => new Date()))().toISOString();
  const newId = deps.newId ?? randomUUID;
  const platform = deps.platform ?? process.platform;

  const q = {
    get: db.prepare('SELECT * FROM systems WHERE id = ?'),
    list: db.prepare('SELECT * FROM systems WHERE space_id = ? ORDER BY name'),
    all: db.prepare('SELECT * FROM systems'),
    space: db.prepare('SELECT id FROM spaces WHERE id = ?'),
    byName: db.prepare('SELECT id FROM systems WHERE space_id = ? AND name = ?'),
    byRepo: db.prepare('SELECT id FROM systems WHERE space_id = ? AND github_repo_id = ?'),
    insert: db.prepare(
      `INSERT INTO systems (id, space_id, name, created_at, github_repo_id, full_name)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    ticketsUsing: db.prepare('SELECT COUNT(*) AS n FROM tickets WHERE system_id = ?'),
    remove: db.prepare('DELETE FROM systems WHERE id = ?'),
    setClone: db.prepare('UPDATE systems SET clone_state = ?, clone_error = ? WHERE id = ?'),
    setFolder: db.prepare(
      `UPDATE systems SET local_path = ?, cloned_by_ppm = ?, clone_state = 'ready', clone_error = NULL WHERE id = ?`,
    ),
    setWorca: db.prepare('UPDATE systems SET worca_project_name = ? WHERE id = ?'),
    setHealth: db.prepare('UPDATE systems SET health_json = ? WHERE id = ?'),
    setFullName: db.prepare('UPDATE systems SET full_name = ? WHERE id = ?'),
  };

  /** Clones in flight: cancel handle, latest progress, and the job (tests wait on it). */
  const jobs = new Map<string, { controller: AbortController; progress: CloneProgress | null; done: Promise<void> }>();

  const row = (id: string): SystemRow => {
    const r = q.get.get(id) as SystemRow | undefined;
    if (!r) throw new PpmFailure('NOT_FOUND', `no system ${id}`);
    return r;
  };
  const repoOf = (r: SystemRow): GitHubRepoRow | undefined =>
    r.github_repo_id != null ? repos.get(r.github_repo_id) : undefined;
  const view = (r: SystemRow): System => toSystem(r, repoOf(r), jobs.get(r.id)?.progress ?? null);
  const changed = (r: SystemRow, progress: CloneProgress | null = null) =>
    deps.onChanged?.({ systemId: r.id, spaceId: r.space_id, progress });
  const requireRepo = (r: SystemRow): GitHubRepoRow => {
    const repo = repoOf(r);
    if (!repo) {
      throw new PpmFailure('ORG_REPO', `${r.full_name ?? r.name} is not in your personal repo list`, {
        fullName: r.full_name ?? r.name,
      });
    }
    return repo;
  };

  const reposRoot = (): string => {
    const { value } = deps.settings.get(SETTING_REPOS_ROOT);
    return typeof value === 'string' && value.trim() ? value : path.join(deps.homeDir, 'PPM', 'repos');
  };

  const checkRoot = async (root: string) => {
    if (!path.isAbsolute(root)) throw validation('NOT_ABSOLUTE', `the repos folder must be an absolute path: ${root}`);
    if (await insideWorkTree(git, root)) {
      throw validation(
        'NESTED_IN_REPO',
        `${root} is inside a git repository; worca refuses to register projects nested in another repo`,
      );
    }
  };

  const worcaProjects = async (): Promise<WorcaProject[]> => {
    try {
      return await worca.listProjects();
    } catch (e) {
      log.warn('worca list failed', e instanceof Error ? e.message : e);
      return [];
    }
  };

  /** A registered worca project whose folder's origin is `fullName`: step 5a, reuse instead of cloning again. */
  const findRegistered = async (fullName: string, projects: WorcaProject[]): Promise<WorcaProject | null> => {
    const want = fullName.toLowerCase();
    for (const p of projects) {
      if (p.missing || !fs.existsSync(p.path)) continue;
      try {
        if ((await originFullName(git, p.path)) === want) return p;
      } catch (e) {
        log.warn(`could not read origin of ${p.path}`, e instanceof Error ? e.message : e);
      }
    }
    return null;
  };

  async function checkHealth(id: string, shared?: { projects: WorcaProject[]; ghOk: boolean }): Promise<System> {
    const r = row(id);
    const repo = repoOf(r);
    const reasons = new Set<HealthCode>();
    if (!repo) reasons.add('REPO_GONE');
    else if (repo.full_name !== r.full_name) q.setFullName.run(repo.full_name, r.id); // a rename is an update

    if (!r.local_path || r.clone_state !== 'ready') reasons.add('NOT_CLONED');
    else if (!fs.existsSync(r.local_path)) reasons.add('PATH_MISSING');
    else {
      try {
        const origin = await originFullName(git, r.local_path);
        if (repo && origin !== repo.full_name.toLowerCase()) reasons.add('ORIGIN_MISMATCH');
        else if (!(await hasCommits(git, r.local_path))) reasons.add('EMPTY_REPO');
      } catch (e) {
        throw external(e, `checking ${r.local_path}`);
      }
    }
    if (repo?.archived) reasons.add('ARCHIVED');
    if (repo && repo.can_push !== 1) reasons.add('NO_PUSH');

    const projects = shared?.projects ?? (await worcaProjects());
    const registered =
      r.worca_project_name != null &&
      r.local_path != null &&
      projects.some(
        (p) =>
          !p.missing &&
          p.name.toLowerCase() === r.worca_project_name?.toLowerCase() &&
          samePath(p.path, r.local_path as string, platform),
      );
    if (!registered) reasons.add('NOT_IN_WORCA');
    const ghOk = shared?.ghOk ?? (await deps.ghAuthOk().catch(() => false));
    if (!ghOk) reasons.add('GH_NOT_AUTHED');

    const ordered = HEALTH_CODES.filter((c) => reasons.has(c));
    const health: Health = { ready: ordered.length === 0, reasons: ordered, checkedAt: now() };
    q.setHealth.run(JSON.stringify(health), r.id);
    const next = row(id);
    changed(next);
    return view(next);
  }

  async function register(id: string): Promise<System> {
    const r = row(id);
    const repo = requireRepo(r);
    if (!r.local_path || r.clone_state !== 'ready') throw validation('NOT_CLONED', `${r.name} has no local copy yet`);
    const dir = r.local_path;
    try {
      const projects = await worca.listProjects();
      const byPath = projects.find((p) => samePath(p.path, dir, platform));
      let name: string;
      if (byPath) name = byPath.name;
      else {
        // worca refuses a second project with the same name, ignoring case: `api` in two accounts would collide.
        const taken = new Set(projects.map((p) => p.name.toLowerCase()));
        const base = worcaNameFor(repo.full_name);
        name = base;
        for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}-${i}`;
        await worca.addProject(name, dir);
        const after = await worca.listProjects();
        if (!after.some((p) => p.name === name && samePath(p.path, dir, platform))) {
          throw new PpmFailure('EXTERNAL', `worca add said yes, but worca list does not show ${name}`);
        }
      }
      q.setWorca.run(name, r.id);
    } catch (e) {
      if (e instanceof WorcaFailed) throw new PpmFailure('EXTERNAL', e.message, { tool: 'worca' });
      throw external(e, 'registering in worca');
    }
    return checkHealth(id);
  }

  /** Register and check, logging instead of throwing: the clone itself worked, health says what is left. */
  const finish = async (id: string) => {
    try {
      await register(id);
    } catch (e) {
      log.warn(`registering system ${id} in worca failed`, e instanceof Error ? e.message : e);
      await checkHealth(id).catch((err) => log.warn(`health of ${id} failed`, err));
    }
  };

  const ensureSetupGit = async () => {
    if (deps.settings.get(SETTING_SETUP_GIT_DONE).value === true) return;
    await ghSetupGit(gh);
    deps.settings.set(SETTING_SETUP_GIT_DONE, true);
  };

  const runClone = async (r: SystemRow, repo: GitHubRepoRow, dest: string, controller: AbortController) => {
    const job = jobs.get(r.id);
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      await cloneRepo(gh, repo.full_name, dest, {
        signal: controller.signal,
        onProgress: (p) => {
          if (job) job.progress = p;
          changed(r, p);
        },
      });
    } catch (e) {
      jobs.delete(r.id);
      // PPM created `dest` (it did not exist), so the partial clone is PPM's to delete.
      fs.rmSync(dest, { recursive: true, force: true });
      if (e instanceof RunAborted) {
        q.setClone.run('none', null, r.id);
        log.info(`clone of ${repo.full_name} cancelled`);
      } else {
        const message = e instanceof Error ? e.message : String(e);
        q.setClone.run('error', message, r.id);
        log.warn(`clone of ${repo.full_name} failed`, message);
      }
      if (q.get.get(r.id)) await checkHealth(r.id).catch(() => changed(r));
      return;
    }
    jobs.delete(r.id);
    if (!q.get.get(r.id)) return; // removed while cloning; the finished clone stays in the repos folder
    try {
      // Pin gh to this repo: a fork's clone has an `upstream` remote that gh pr create would otherwise prefer.
      await setGhDefault(gh, dest, repo.full_name);
    } catch (e) {
      log.warn(`gh repo set-default in ${dest} failed`, e instanceof Error ? e.message : e);
    }
    await ensureSetupGit().catch((e) => log.warn('gh auth setup-git failed', e instanceof Error ? e.message : e));
    q.setFolder.run(dest, 1, r.id);
    changed(row(r.id));
    await finish(r.id);
  };

  /** Use `dir` as the system's copy (found in worca, or picked by you). Read only: nothing in it changes. */
  const adopt = async (r: SystemRow, dir: string) => {
    q.setFolder.run(path.resolve(dir), 0, r.id);
    changed(row(r.id));
    await finish(r.id);
    return view(row(r.id));
  };

  return {
    reposRoot,

    async setReposRoot(root: string): Promise<string> {
      const resolved = path.resolve(root.trim());
      await checkRoot(resolved);
      deps.settings.set(SETTING_REPOS_ROOT, resolved);
      return resolved;
    },

    list(spaceId: string): System[] {
      if (!q.space.get(spaceId)) throw new PpmFailure('NOT_FOUND', `no space ${spaceId}`);
      return (q.list.all(spaceId) as unknown as SystemRow[]).map(view);
    },

    get: (id: string): System => view(row(id)),

    /** Turn a cached personal repo into a system of the space. Archived repos can't be added. */
    async add(input: { spaceId: string; githubRepoId: number }): Promise<System> {
      if (!q.space.get(input.spaceId)) throw new PpmFailure('NOT_FOUND', `no space ${input.spaceId}`);
      const repo = repos.get(input.githubRepoId);
      if (!repo) {
        throw new PpmFailure('ORG_REPO', `repo ${input.githubRepoId} is not one of your personal repos`, {
          fullName: String(input.githubRepoId),
        });
      }
      if (repo.archived) throw validation('ARCHIVED', `${repo.full_name} is archived`);
      if (q.byRepo.get(input.spaceId, repo.id)) {
        throw validation('DUPLICATE', `${repo.full_name} is already a system of this space`);
      }
      const name = q.byName.get(input.spaceId, repo.name) ? repo.full_name : repo.name;
      if (q.byName.get(input.spaceId, name)) throw validation('DUPLICATE', `a system named ${name} already exists`);
      const id = newId();
      q.insert.run(id, input.spaceId, name, now(), repo.id, repo.full_name);
      if (repo.fork && !repo.parent_full_name) {
        try {
          const full = await deps.fetchRepo(repo.full_name);
          repos.setParent(repo.id, full.parent?.full_name ?? null);
        } catch (e) {
          log.warn(`could not read the parent of fork ${repo.full_name}`, e instanceof Error ? e.message : e);
        }
      }
      return checkHealth(id);
    },

    /**
     * Remove a system from the space. Refused while tickets point at it. Its folder and worca project stay: they may
     * hold work, and a reused folder was never PPM's.
     */
    remove(id: string): { removed: true } {
      const r = row(id);
      const { n } = q.ticketsUsing.get(id) as { n: number };
      if (n > 0) throw validation('IN_USE', `${n} ticket(s) use ${r.name}`, { tickets: n });
      jobs.get(id)?.controller.abort();
      q.remove.run(id);
      changed(r);
      return { removed: true };
    },

    /**
     * Find or clone the local copy (step 5), then register it in worca and check its health. Answers at once; a
     * clone runs on and reports through `onChanged` (with progress).
     */
    async setUp(id: string): Promise<System> {
      const r = row(id);
      if (jobs.has(id)) return view(r);
      const repo = requireRepo(r);
      if (r.clone_state === 'ready' && r.local_path && fs.existsSync(r.local_path)) {
        await finish(id);
        return view(row(id));
      }
      // 5a: worca already knows a folder of this repo.
      const known = await findRegistered(repo.full_name, await worcaProjects());
      if (known) {
        log.info(`reusing worca project ${known.name} at ${known.path} for ${repo.full_name}`);
        return adopt(r, known.path);
      }
      // 5b: clone into <reposRoot>/<owner>/<repo>.
      const root = reposRoot();
      await checkRoot(root);
      const dest = path.join(root, repo.owner, repo.name);
      if (fs.existsSync(dest) && fs.readdirSync(dest).length > 0) {
        const origin = await originFullName(git, dest).catch(() => null);
        if (origin === repo.full_name.toLowerCase()) return adopt(r, dest);
        throw validation('DEST_EXISTS', `${dest} already exists and is not a clone of ${repo.full_name}`, { dest });
      }
      if (fs.existsSync(dest)) fs.rmdirSync(dest);
      q.setClone.run('cloning', null, id);
      const controller = new AbortController();
      const job = { controller, progress: null as CloneProgress | null, done: Promise.resolve() };
      jobs.set(id, job);
      job.done = runClone(r, repo, dest, controller);
      const started = row(id);
      changed(started);
      return view(started);
    },

    /** Stop a running clone; the partial folder is deleted. */
    cancelClone(id: string): System {
      const r = row(id);
      jobs.get(id)?.controller.abort();
      return view(r);
    },

    /** "Use an existing folder…": it must be the top of a clone whose origin is this repo. */
    async adoptFolder(id: string, dir: string): Promise<System> {
      const r = row(id);
      const repo = requireRepo(r);
      if (jobs.has(id)) throw validation('CLONING', `${r.name} is being cloned`);
      const resolved = path.resolve(dir);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw validation('PATH_MISSING', `${resolved} is not a folder`);
      }
      try {
        const top = await workTreeRoot(git, resolved);
        if (!top || !samePath(top, resolved, platform)) {
          throw validation('NOT_REPO_ROOT', `${resolved} is not the top folder of a git clone`);
        }
        const origin = await originFullName(git, resolved);
        if (origin !== repo.full_name.toLowerCase()) {
          throw validation(
            'ORIGIN_MISMATCH',
            `${resolved} is a clone of ${origin ?? 'no GitHub repo'}, not ${repo.full_name}`,
          );
        }
      } catch (e) {
        throw external(e, `reading ${resolved}`);
      }
      return adopt(r, resolved);
    },

    register,
    checkHealth: (id: string) => checkHealth(id),

    /** Check every system of the space (or all), sharing one `worca list` and one `gh auth status`. */
    async checkAll(spaceId?: string): Promise<System[]> {
      const rows = (spaceId ? q.list.all(spaceId) : q.all.all()) as unknown as SystemRow[];
      if (rows.length === 0) return [];
      const shared = { projects: await worcaProjects(), ghOk: await deps.ghAuthOk().catch(() => false) };
      const out: System[] = [];
      for (const r of rows) {
        try {
          out.push(await checkHealth(r.id, shared));
        } catch (e) {
          log.warn(`health check of ${r.name} failed`, e instanceof Error ? e.message : e);
          out.push(view(r));
        }
      }
      return out;
    },

    /** Tests: resolves once the system's clone (if any) has finished. */
    whenIdle: (id: string): Promise<void> => jobs.get(id)?.done ?? Promise.resolve(),
  };
}
