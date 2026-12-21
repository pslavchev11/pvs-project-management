/**
 * The systems service against real git (local repos whose origin is a github.com URL, no network), a fake gh that
 * "clones" by creating such a repo, and a fake worca with worca's own name rule.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/client';
import { createSettingsStore } from '../../src/main/db/settings';
import { RunAborted, type RunOptions, type RunResult, runFile, type ToolRunner } from '../../src/main/env/run';
import { findExecutable } from '../../src/main/env/tools';
import { type ApiRepo, createRepoCache } from '../../src/main/github/repos';
import type { Logger } from '../../src/main/log';
import { createSystemService, type SystemChange } from '../../src/main/systems/service';
import { createTicketService } from '../../src/main/tickets/service';
import type { WorcaCli, WorcaProject } from '../../src/main/worca/cli';
import { WorcaFailed } from '../../src/main/worca/cli';
import { localHuman } from '../../src/shared/workflow/machine';
import { apiRepo } from '../github/fake-github';

const gitFile = findExecutable('git');
const git: ToolRunner = (args, options) => runFile(gitFile as string, args, options);
const quiet: Logger = { file: '', debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

/** A local repo whose origin claims to be `fullName` on github.com. */
async function makeRepo(dir: string, fullName: string, options: { commit?: boolean; ssh?: boolean } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const g = (...args: string[]) => git(['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
  await g('init', '-q');
  const url = options.ssh ? `git@github.com:${fullName}.git` : `https://github.com/${fullName}.git`;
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

function fakeGh(options: { empty?: Set<string>; hang?: boolean; authOk?: boolean } = {}) {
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
    if (args[0] === 'auth' && args[1] === 'status')
      return options.authOk === false ? { code: 1, stdout: '', stderr: 'no' } : ok();
    return ok();
  };
  return { run, calls };
}

function fakeWorca(initial: WorcaProject[] = []) {
  const projects = [...initial];
  const cli: WorcaCli = {
    run: async () => ({ code: 0, stdout: '', stderr: '' }),
    listProjects: async () => projects.map((p) => ({ ...p })),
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
  options: { gh?: ReturnType<typeof fakeGh>; worca?: ReturnType<typeof fakeWorca>; listed?: ApiRepo[] } = {},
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
  const service = createSystemService({
    db,
    repos,
    fetchRepo: async (fullName) => (fullName === 'me/lib' ? { parent: { full_name: 'upstream-owner/lib' } } : {}),
    git,
    gh: gh.run,
    worca: worca.cli,
    ghAuthOk: async () => (await gh.run(['auth', 'status'])).code === 0,
    settings,
    homeDir: home,
    log: quiet,
    onChanged: (c) => changes.push(c),
  });
  const tickets = createTicketService({ db });
  const space = tickets.createSpace({ key: 'TRV', name: 'Travelmc' });
  return { db, repos, gh, worca, service, tickets, space, home, changes, settings };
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
});
