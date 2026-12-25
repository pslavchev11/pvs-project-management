/**
 * The systems service against real git (local repos whose origin is a github.com URL, no network), a fake gh that
 * "clones" by creating such a repo, and a fake worca with worca's own name rule.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../src/main/db/client';
import { createSettingsStore } from '../../src/main/db/settings';
import {
  RunAborted,
  type RunOptions,
  type RunResult,
  runFile,
  ToolMissing,
  type ToolRunner,
} from '../../src/main/env/run';
import { findExecutable } from '../../src/main/env/tools';
import { type ApiRepo, createRepoCache } from '../../src/main/github/repos';
import type { Logger } from '../../src/main/log';
import { createSystemService, type SystemChange, type SystemServiceDeps } from '../../src/main/systems/service';
import { createTicketService } from '../../src/main/tickets/service';
import type { WorcaCli, WorcaProject } from '../../src/main/worca/cli';
import { WorcaFailed } from '../../src/main/worca/cli';
import { localHuman } from '../../src/shared/workflow/machine';
import { apiRepo } from '../github/fake-github';

const gitFile = findExecutable('git');
const git: ToolRunner = (args, options) => runFile(gitFile as string, args, options);
const quiet: Logger = { file: '', debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

/** A local repo whose origin claims to be `fullName` on github.com. */
async function makeRepo(
  dir: string,
  fullName: string,
  options: { commit?: boolean; ssh?: boolean; url?: string } = {},
) {
  fs.mkdirSync(dir, { recursive: true });
  const g = (...args: string[]) => git(['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
  await g('init', '-q');
  const url = options.url ?? (options.ssh ? `git@github.com:${fullName}.git` : `https://github.com/${fullName}.git`);
  await g('remote', 'add', 'origin', url);
  if (options.commit !== false) {
    fs.writeFileSync(path.join(dir, 'README.md'), '# hi\n');
    await g('add', '.');
    await g('commit', '-q', '-m', 'init');
  }
}

interface GhCall {
  args: readonly string[];
  cwd: string | undefined;
}

function fakeGh(
  options: { empty?: Set<string>; hang?: boolean; authOk?: boolean; onSetDefault?: () => Promise<void> } = {},
) {
  const calls: GhCall[] = [];
  const run: ToolRunner = async (args, opts: RunOptions = {}) => {
    calls.push({ args, cwd: opts.cwd });
    const ok = (stdout = ''): RunResult => ({ code: 0, stdout, stderr: '' });
    if (args[0] === 'repo' && args[1] === 'clone') {
      const [, , fullName = '', dest = ''] = args;
      fs.mkdirSync(dest, { recursive: true });
      opts.onStderr?.('Cloning into...\nReceiving objects:  50% (1/2)\r');
      if (options.hang) {
        fs.writeFileSync(path.join(dest, 'partial'), 'x');
        await new Promise<void>((_resolve, reject) => {
          opts.signal?.addEventListener('abort', () => reject(new RunAborted('gh repo')));
        });
      }
      await makeRepo(dest, fullName, { commit: !options.empty?.has(fullName) });
      opts.onStderr?.('Receiving objects: 100% (2/2), done.\n');
      return ok();
    }
    if (args[0] === 'repo' && args[1] === 'set-default') await options.onSetDefault?.();
    if (args[0] === 'auth' && args[1] === 'status')
      return options.authOk === false ? { code: 1, stdout: '', stderr: 'no' } : ok();
    return ok();
  };
  return { run, calls };
}

function fakeWorca(initial: WorcaProject[] = [], options: { failList?: boolean; lowercase?: boolean } = {}) {
  const projects = [...initial];
  const cli: WorcaCli = {
    run: async () => ({ code: 0, stdout: '', stderr: '' }),
    runsByTag: async () => [],
    runUrl: async () => null,
    listProjects: async () => {
      if (options.failList) throw new WorcaFailed('list', { code: 1, stdout: '', stderr: 'worca: config is locked' });
      return projects.map((p) => ({ ...p, name: options.lowercase ? p.name.toLowerCase() : p.name }));
    },
    addProject: async (name, dir) => {
      if (projects.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
        throw new WorcaFailed('add', {
          code: 1,
          stdout: '',
          stderr: `worca: a project named "${name}" already exists`,
        });
      }
      projects.push({ name, path: dir, missing: false });
    },
  };
  return { cli, projects };
}

let dir: string;
let dbs: ReturnType<typeof openDatabase>[];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm systems-'));
  dbs = [];
});
afterEach(() => {
  for (const d of dbs) if (d.db.isOpen) d.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const mine = apiRepo('me/app');
const api = apiRepo('me/api');
const otherApi = apiRepo('friend/api', { permissions: { push: false } });
const empty = apiRepo('me/empty', { size: 0 });
const old = apiRepo('me/old', { archived: true });
const fork = apiRepo('me/lib', { fork: true });

function setup(
  options: {
    gh?: ReturnType<typeof fakeGh>;
    worca?: ReturnType<typeof fakeWorca>;
    listed?: ApiRepo[];
    git?: ToolRunner;
    sshHost?: (alias: string) => Promise<string | null>;
  } = {},
) {
  const opened = openDatabase(path.join(dir, `ppm-${dbs.length}.db`));
  dbs.push(opened);
  const db = opened.db;
  const repos = createRepoCache(db);
  repos.replaceAll(options.listed ?? [mine, api, otherApi, empty, old, fork], '2026-12-21T00:00:00.000Z');
  const gh = options.gh ?? fakeGh();
  const worca = options.worca ?? fakeWorca();
  const settings = createSettingsStore(db);
  const home = path.join(dir, `home-${dbs.length}`);
  fs.mkdirSync(home, { recursive: true });
  const changes: SystemChange[] = [];
  const deps: SystemServiceDeps = {
    db,
    repos,
    fetchRepo: async (fullName) => (fullName === 'me/lib' ? { parent: { full_name: 'upstream-owner/lib' } } : {}),
    git: options.git ?? git,
    ...(options.sshHost ? { sshHost: options.sshHost } : {}),
    gh: gh.run,
    worca: worca.cli,
    ghAuthOk: async () => (await gh.run(['auth', 'status'])).code === 0,
    settings,
    homeDir: home,
    log: quiet,
    onChanged: (c) => changes.push(c),
  };
  const service = createSystemService(deps);
  const tickets = createTicketService({ db });
  const space = tickets.createSpace({ key: 'TRV', name: 'Travelmc' });
  /** PPM started again on the same database (nothing in memory survives). */
  const restart = () => createSystemService(deps);
  return { db, repos, gh, worca, service, tickets, space, home, changes, settings, restart };
}

const setUpAndWait = async (s: ReturnType<typeof setup>['service'], id: string) => {
  await s.setUp(id);
  await s.whenIdle(id);
  return s.get(id);
};

describe.skipIf(!gitFile)('systems service', () => {
  it('adds only cached personal repos, never archived ones, and names collisions owner/repo', async () => {
    const { service, space } = setup();
    await expect(service.add({ spaceId: space.id, githubRepoId: 999_999 })).rejects.toMatchObject({ code: 'ORG_REPO' });
    await expect(service.add({ spaceId: space.id, githubRepoId: old.id })).rejects.toMatchObject({
      details: { code: 'ARCHIVED' },
    });
    const a = await service.add({ spaceId: space.id, githubRepoId: api.id });
    const b = await service.add({ spaceId: space.id, githubRepoId: otherApi.id });
    expect([a.name, b.name]).toEqual(['api', 'friend/api']);
    await expect(service.add({ spaceId: space.id, githubRepoId: api.id })).rejects.toMatchObject({
      details: { code: 'DUPLICATE' },
    });
    expect(a.health).toMatchObject({ ready: false, reason: 'NOT_CLONED', reasons: ['NOT_CLONED', 'NOT_IN_WORCA'] });
    expect(b.health?.reasons).toContain('NO_PUSH');
  });

  it('clones with progress, pins gh to the repo, registers owner-repo, and becomes ready', async () => {
    const s = setup();
    const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
    const started = await s.service.setUp(added.id);
    expect(started.clone.state).toBe('cloning');
    await s.service.whenIdle(added.id);
    const done = s.service.get(added.id);
    const dest = path.join(s.home, 'PPM', 'repos', 'me', 'app');
    expect(done).toMatchObject({
      localPath: dest,
      clonedByPpm: true,
      clone: { state: 'ready', error: null, progress: null },
      worcaProjectName: 'me-app',
      health: { ready: true, reasons: [] },
    });
    expect(s.changes.some((c) => c.progress?.percent === 50)).toBe(true);
    expect(s.gh.calls.map((c) => c.args.slice(0, 2).join(' '))).toEqual(
      expect.arrayContaining(['repo clone', 'repo set-default', 'auth setup-git']),
    );
    const setDefault = s.gh.calls.find((c) => c.args[1] === 'set-default');
    expect(setDefault).toMatchObject({ args: ['repo', 'set-default', 'me/app'], cwd: dest });
    expect(s.worca.projects).toEqual([{ name: 'me-app', path: dest, missing: false }]);
  });

  it('reuses a folder worca already has for the same repo (ssh vs https) instead of cloning again', async () => {
    const existing = path.join(dir, 'work', 'app');
    await makeRepo(existing, 'Me/App', { ssh: true });
    const worca = fakeWorca([{ name: 'app', path: existing, missing: false }]);
    const s = setup({ worca });
    const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
    const done = await setUpAndWait(s.service, added.id);
    expect(done).toMatchObject({
      localPath: existing,
      clonedByPpm: false,
      worcaProjectName: 'app',
      health: { ready: true },
    });
    expect(s.gh.calls.some((c) => c.args[1] === 'clone')).toBe(false);
    expect(worca.projects).toHaveLength(1);
  });

  it('marks an empty repo EMPTY_REPO and a read-only one NO_PUSH', async () => {
    const s = setup({ gh: fakeGh({ empty: new Set(['me/empty']) }) });
    const e = await s.service.add({ spaceId: s.space.id, githubRepoId: empty.id });
    expect((await setUpAndWait(s.service, e.id)).health).toMatchObject({ ready: false, reasons: ['EMPTY_REPO'] });
    const ro = await s.service.add({ spaceId: s.space.id, githubRepoId: otherApi.id });
    expect((await setUpAndWait(s.service, ro.id)).health).toMatchObject({ ready: false, reasons: ['NO_PUSH'] });
  });

  it('the engine refuses Ready for an agent ticket on an unready system, with the health reason', async () => {
    const s = setup({ gh: fakeGh({ empty: new Set(['me/empty']) }) });
    const e = await s.service.add({ spaceId: s.space.id, githubRepoId: empty.id });
    await setUpAndWait(s.service, e.id);
    const me = localHuman();
    const t = s.tickets.create(
      {
        spaceId: s.space.id,
        title: 'Agent work',
        descriptionMd: '',
        type: 'feature',
        route: 'agent',
        systemId: e.id,
        owner: null,
        agentAskQuestions: true,
        agentPrMode: 'ready',
      },
      me,
    );
    const approved = s.tickets.transition({ id: t.id, action: 'approve', expectedVersion: t.version }, me).ticket;
    const details = s.tickets.get(approved.id, me);
    expect(details.drops.refused).toContainEqual(
      expect.objectContaining({
        status: 'ready',
        refusal: expect.objectContaining({ code: 'GUARD', reason: 'EMPTY_REPO' }),
      }),
    );
    const ready = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
    await setUpAndWait(s.service, ready.id);
    s.tickets.update(approved.id, approved.version, { systemId: ready.id }, me);
    expect(s.tickets.get(approved.id, me).drops.targets.map((d) => d.status)).toContain('ready');
  });

  it('picks a free worca name: worca refuses duplicates ignoring case', async () => {
    const worca = fakeWorca([{ name: 'ME-API', path: path.join(dir, 'elsewhere'), missing: false }]);
    const s = setup({ worca });
    const added = await s.service.add({ spaceId: s.space.id, githubRepoId: api.id });
    expect((await setUpAndWait(s.service, added.id)).worcaProjectName).toBe('me-api-2');
  });

  it('shows the parent of a fork', async () => {
    const s = setup();
    expect((await s.service.add({ spaceId: s.space.id, githubRepoId: fork.id })).forkOf).toBe('upstream-owner/lib');
  });

  it('refuses a repos folder inside a git work tree', async () => {
    const s = setup();
    const outer = path.join(dir, 'dotfiles');
    await makeRepo(outer, 'me/dotfiles');
    await expect(s.service.setReposRoot(path.join(outer, 'repos'))).rejects.toMatchObject({
      details: { code: 'NESTED_IN_REPO' },
    });
    expect(await s.service.setReposRoot(path.join(dir, 'clean'))).toBe(path.join(dir, 'clean'));
  });

  it('a cancelled clone deletes the partial folder and goes back to not cloned', async () => {
    const s = setup({ gh: fakeGh({ hang: true }) });
    const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
    await s.service.setUp(added.id);
    const dest = path.join(s.home, 'PPM', 'repos', 'me', 'app');
    for (let i = 0; i < 50 && !fs.existsSync(path.join(dest, 'partial')); i++)
      await new Promise((r) => setTimeout(r, 10));
    s.service.cancelClone(added.id);
    await s.service.whenIdle(added.id);
    expect(fs.existsSync(dest)).toBe(false);
    expect(s.service.get(added.id)).toMatchObject({ clone: { state: 'none' }, health: { reason: 'NOT_CLONED' } });
  });

  it('"Use an existing folder" checks the origin and never changes the folder', async () => {
    const s = setup();
    const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
    const wrong = path.join(dir, 'wrong');
    await makeRepo(wrong, 'me/other');
    await expect(s.service.adoptFolder(added.id, wrong)).rejects.toMatchObject({
      details: { code: 'ORIGIN_MISMATCH' },
    });
    const right = path.join(dir, 'right');
    await makeRepo(right, 'me/app');
    const done = await s.service.adoptFolder(added.id, right);
    expect(done).toMatchObject({ localPath: right, clonedByPpm: false, health: { ready: true } });
    expect(s.gh.calls.some((c) => c.args[1] === 'set-default')).toBe(false);
  });

  it('health follows the folder and gh: PATH_MISSING, ORIGIN_MISMATCH, GH_NOT_AUTHED', async () => {
    const gh = fakeGh();
    const s = setup({ gh });
    const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
    const done = await setUpAndWait(s.service, added.id);
    const local = done.localPath as string;
    await git(['-C', local, 'remote', 'set-url', 'origin', 'https://github.com/me/other.git']);
    expect((await s.service.checkHealth(added.id)).health?.reasons).toEqual(['ORIGIN_MISMATCH']);
    fs.rmSync(local, { recursive: true, force: true });
    expect((await s.service.checkHealth(added.id)).health?.reasons).toEqual(['PATH_MISSING']);
    const signedOut = setup({ gh: fakeGh({ authOk: false }) });
    const other = await signedOut.service.add({ spaceId: signedOut.space.id, githubRepoId: api.id });
    expect(other.health?.reasons).toContain('GH_NOT_AUTHED');
  });

  it('a repo that left the personal list reads REPO_GONE', async () => {
    const s = setup();
    const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
    s.repos.replaceAll([api], '2026-12-21T01:00:00.000Z');
    expect((await s.service.checkHealth(added.id)).health?.reason).toBe('REPO_GONE');
    await expect(s.service.setUp(added.id)).rejects.toMatchObject({ code: 'ORG_REPO' });
  });

  it('refuses to remove a system tickets use; otherwise keeps its folder', async () => {
    const s = setup();
    const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
    s.tickets.create(
      {
        spaceId: s.space.id,
        title: 'x',
        descriptionMd: '',
        type: 'bug',
        route: 'agent',
        systemId: added.id,
        owner: null,
        agentAskQuestions: true,
        agentPrMode: 'ready',
      },
      localHuman(),
    );
    expect(() => s.service.remove(added.id)).toThrow(/ticket/);
    const free = await s.service.add({ spaceId: s.space.id, githubRepoId: api.id });
    const done = await setUpAndWait(s.service, free.id);
    expect(s.service.remove(free.id)).toEqual({ removed: true });
    expect(fs.existsSync(done.localPath as string)).toBe(true);
  });
  describe('review fixes', () => {
    const destOf = (s: ReturnType<typeof setup>) => path.join(s.home, 'PPM', 'repos', 'me', 'app');
    const waitFor = async (check: () => boolean) => {
      for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
    };

    it('a clone cut off by quitting is reset at start: marked failed, its partial folder deleted, never adopted', async () => {
      const s = setup();
      const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
      const dest = destOf(s);
      // What a crash mid-clone leaves: a .git whose origin is already the right repo.
      await makeRepo(dest, 'me/app', { commit: false });
      s.db
        .prepare(`UPDATE systems SET clone_state = 'cloning', local_path = ?, cloned_by_ppm = 1 WHERE id = ?`)
        .run(dest, added.id);

      const after = s.restart();
      expect(after.get(added.id)).toMatchObject({
        clone: { state: 'error', error: 'PPM closed during the clone' },
        localPath: null,
      });
      expect(fs.existsSync(dest)).toBe(false);

      await after.setUp(added.id);
      await after.whenIdle(added.id);
      expect(s.gh.calls.filter((c) => c.args[1] === 'clone')).toHaveLength(1);
      expect(after.get(added.id)).toMatchObject({ clonedByPpm: true, health: { ready: true } });
    });

    it('a partial folder that cannot be deleted leaves the system failed, not cloning; the next try clones fresh', async () => {
      const options = { hang: true };
      const s = setup({ gh: fakeGh(options) });
      const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
      const dest = destOf(s);
      await s.service.setUp(added.id);
      await waitFor(() => fs.existsSync(path.join(dest, 'partial')));
      const rm = vi.spyOn(fs, 'rmSync').mockImplementation(() => {
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      });
      try {
        s.service.cancelClone(added.id);
        await s.service.whenIdle(added.id); // resolves: the job never rejects
      } finally {
        rm.mockRestore();
      }
      expect(s.service.get(added.id)).toMatchObject({ clone: { state: 'error' }, localPath: dest });
      expect(s.service.get(added.id).clone.error).toMatch(/could not be deleted/);

      options.hang = false;
      await setUpAndWait(s.service, added.id);
      expect(s.service.get(added.id)).toMatchObject({ clonedByPpm: true, health: { ready: true } });
      expect(fs.existsSync(path.join(dest, 'partial'))).toBe(false);
    });

    it('two setUp calls at once start one clone', async () => {
      const s = setup();
      const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
      await Promise.all([s.service.setUp(added.id), s.service.setUp(added.id)]);
      await s.service.whenIdle(added.id);
      expect(s.gh.calls.filter((c) => c.args[1] === 'clone')).toHaveLength(1);
      expect(s.service.get(added.id)).toMatchObject({ health: { ready: true } });
    });

    it('removing a system while gh repo set-default runs ends the job quietly and keeps the clone', async () => {
      let removeNow = () => {};
      const s = setup({ gh: fakeGh({ onSetDefault: async () => removeNow() }) });
      const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
      removeNow = () => void s.service.remove(added.id);
      await s.service.setUp(added.id);
      await s.service.whenIdle(added.id);
      expect(() => s.service.get(added.id)).toThrow(/no system/);
      expect(fs.existsSync(path.join(destOf(s), '.git'))).toBe(true);
    });

    it('does not clone a second copy when worca list fails: worca may already have one', async () => {
      const s = setup({ worca: fakeWorca([], { failList: true }) });
      const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
      await expect(s.service.setUp(added.id)).rejects.toMatchObject({ code: 'EXTERNAL', details: { tool: 'worca' } });
      expect(s.gh.calls.some((c) => c.args[1] === 'clone')).toBe(false);
    });

    it('refuses a relative repos folder instead of resolving it against the working directory', async () => {
      const s = setup();
      for (const bad of ['repos', './repos', ...(process.platform === 'win32' ? ['D:', 'D:repos', '\\repos'] : [])]) {
        await expect(s.service.setReposRoot(bad)).rejects.toMatchObject({ details: { code: 'NOT_ABSOLUTE' } });
      }
    });

    it('registration accepts the name back in another case', async () => {
      const upper = apiRepo('Me/Tools');
      const s = setup({ worca: fakeWorca([], { lowercase: true }), listed: [upper] });
      const added = await s.service.add({ spaceId: s.space.id, githubRepoId: upper.id });
      const done = await setUpAndWait(s.service, added.id);
      expect(done).toMatchObject({ worcaProjectName: 'Me-Tools', health: { ready: true } });
    });

    it('without git, Save and Clone answer EXTERNAL naming git', async () => {
      const noGit: ToolRunner = () => Promise.reject(new ToolMissing('git'));
      const s = setup({ git: noGit });
      await expect(s.service.setReposRoot(path.join(dir, 'clean'))).rejects.toMatchObject({
        code: 'EXTERNAL',
        details: { tool: 'git' },
      });
    });

    it('an SSH host alias that ssh maps to github.com counts as the repo', async () => {
      const s = setup({ sshHost: async (alias) => (alias === 'github-work' ? 'github.com' : null) });
      const added = await s.service.add({ spaceId: s.space.id, githubRepoId: mine.id });
      const folder = path.join(dir, 'aliased');
      await makeRepo(folder, 'me/app', { url: 'git@github-work:me/app.git' });
      expect(await s.service.adoptFolder(added.id, folder)).toMatchObject({ health: { ready: true } });
      const other = path.join(dir, 'other-host');
      await makeRepo(other, 'me/app', { url: 'git@gitlab-work:me/app.git' });
      await expect(s.service.adoptFolder(added.id, other)).rejects.toMatchObject({
        details: { code: 'ORIGIN_MISMATCH' },
      });
    });
  });
});
