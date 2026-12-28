/**
 * pulls.ts against the fake GitHub, and (only with PPM_TEST_GITHUB_TOKEN and PPM_TEST_GITHUB_REPO=owner/repo, a
 * throwaway personal repo you own) against the real one: draft → ready → mergeable, a stale sha refused, the right
 * sha merged and the branch deleted.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/client';
import { EtagCache } from '../../src/main/github/client';
import {
  findPullByHead,
  getMergeReadiness,
  getPull,
  MergeRefused,
  markReadyForReview,
  mergePull,
} from '../../src/main/github/pulls';
import { createRepoCache } from '../../src/main/github/repos';
import { createGitHubService } from '../../src/main/github/service';
import { createPatStore, createTokenProvider } from '../../src/main/github/token';
import type { Logger } from '../../src/main/log';
import { apiRepo, type FakeRequest, fakeGitHub } from './fake-github';

const quiet: Logger = { file: '', debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const TOKEN = `gho_${'t'.repeat(36)}`;

let dir: string;
let dbs: ReturnType<typeof openDatabase>[];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm pulls-'));
  dbs = [];
});
afterEach(() => {
  for (const d of dbs) if (d.db.isOpen) d.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function service(options: { token: string; fetch?: typeof fetch; baseUrl?: string }) {
  const opened = openDatabase(path.join(dir, `ppm-${dbs.length}.db`));
  dbs.push(opened);
  const cache = createRepoCache(opened.db);
  const pat = createPatStore({
    file: path.join(dir, 'pat.bin'),
    safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.alloc(0), decryptString: () => '' },
  });
  const tokens = createTokenProvider({
    gh: async () => ({ code: 0, stdout: options.token, stderr: '' }),
    pat,
  });
  return {
    cache,
    github: createGitHubService({
      tokens,
      cache,
      etags: new EtagCache(),
      log: quiet,
      ...(options.fetch ? { fetch: options.fetch, retries: 0 } : {}),
      ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
    }),
  };
}

// --- against the fake ----------------------------------------------------------------------------------------------

const BASE = 'https://api.github.test';
const repo = apiRepo('me/app');

const pull = (over: Record<string, unknown> = {}) => ({
  number: 7,
  node_id: 'PR_node7',
  state: 'open',
  merged: false,
  draft: false,
  html_url: 'https://github.com/me/app/pull/7',
  title: 'Agent work',
  base: { ref: 'main' },
  head: { ref: 'worca/trv-1', sha: 'abc123', repo: { full_name: 'me/app' } },
  additions: 3,
  deletions: 1,
  changed_files: 1,
  mergeable: true,
  mergeable_state: 'clean',
  ...over,
});

function fakeRepo(
  state: {
    pull: ReturnType<typeof pull>;
    reads?: Record<string, unknown>[];
    checks?: { status: string; conclusion: string | null }[];
  },
  repoSettings: Record<string, boolean> = {},
) {
  let read = 0;
  return fakeGitHub({
    'GET /user/repos': () => ({ body: [repo, apiRepo('acme/secret', { ownerType: 'Organization' })] }),
    'GET /repos/me/app': () => ({ body: { ...repo, ...repoSettings } }),
    'GET /repos/me/app/pulls': () => ({ body: [{ ...state.pull, number: 5 }, state.pull] }),
    'GET /repos/me/app/pulls/7': () => {
      const over = state.reads?.[read++] ?? {};
      return { body: { ...state.pull, ...over } };
    },
    'GET /repos/me/app/pulls/5': () => ({ body: { ...state.pull, number: 5 } }),
    'GET /repos/me/app/commits/abc123/check-runs': () => ({
      body: { total_count: state.checks?.length ?? 0, check_runs: state.checks ?? [] },
    }),
    'GET /repos/me/app/commits/abc123/status': () => ({ body: { state: 'success', statuses: [] } }),
    'PUT /repos/me/app/pulls/7/merge': (req: FakeRequest) =>
      (req.body as { sha: string }).sha === state.pull.head.sha
        ? { body: { merged: true, sha: 'merge999' } }
        : { status: 409, body: { message: 'Head branch was modified. Review and try the merge again.' } },
    'DELETE /repos/me/app/git/refs/heads%2Fworca%2Ftrv-1': () => ({ status: 204 }),
    'POST /graphql': () => ({ body: { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } } }),
  });
}

const connect = async (gh: ReturnType<typeof fakeGitHub>) => {
  const s = service({ token: TOKEN, fetch: gh.fetch, baseUrl: BASE });
  await s.github.refreshRepos();
  return s.github;
};

describe('pulls (fake GitHub)', () => {
  it('findPullByHead asks for owner:branch in any state and returns the newest', async () => {
    const gh = fakeRepo({ pull: pull() });
    const github = await connect(gh);
    const found = await github.withClient((o) => findPullByHead(o, 'me', 'app', 'worca/trv-1'));
    expect(found).toMatchObject({ number: 7, head: { ref: 'worca/trv-1', sha: 'abc123' }, additions: 3 });
    const list = gh.requests.find((r) => r.path.startsWith('/repos/me/app/pulls?'));
    expect(list?.path).toContain('head=me%3Aworca%2Ftrv-1');
    expect(list?.path).toContain('state=all');
  });

  it('re-reads a lazily computed mergeable, and offers only the methods the repo allows', async () => {
    const waits: number[] = [];
    const gh = fakeRepo(
      { pull: pull(), reads: [{ mergeable: null, mergeable_state: 'unknown' }, { mergeable: null }] },
      { allow_merge_commit: false, allow_rebase_merge: false, allow_squash_merge: true },
    );
    const github = await connect(gh);
    const r = await github.withClient((o) =>
      getMergeReadiness(o, 'me', 'app', 7, { wait: async (ms) => void waits.push(ms) }),
    );
    expect(waits).toEqual([2000, 2000]);
    expect(r).toMatchObject({ canMerge: true, reasons: [], allowedMethods: ['squash'] });
  });

  it('says why not: draft, conflicts, checks, protection, still computing', async () => {
    const reasons = async (p: ReturnType<typeof pull>, checks?: { status: string; conclusion: string | null }[]) => {
      const github = await connect(fakeRepo({ pull: p, ...(checks ? { checks } : {}) }));
      return github.withClient((o) => getMergeReadiness(o, 'me', 'app', 7, { wait: async () => {} }));
    };
    expect((await reasons(pull({ draft: true, mergeable_state: 'draft' }))).reasons).toEqual(['DRAFT']);
    expect((await reasons(pull({ mergeable: false, mergeable_state: 'dirty' }))).reasons).toEqual(['CONFLICTS']);
    const failing = await reasons(pull({ mergeable_state: 'blocked' }), [
      { status: 'completed', conclusion: 'failure' },
      { status: 'in_progress', conclusion: null },
    ]);
    expect(failing).toMatchObject({ canMerge: false, reasons: ['CHECKS_FAILING', 'CHECKS_PENDING'] });
    expect(failing.checks).toEqual({ passed: 0, failed: 1, pending: 1 });
    expect((await reasons(pull({ mergeable_state: 'blocked' }))).reasons).toEqual(['BLOCKED_BY_PROTECTION']);
    const unknown = await reasons(pull({ mergeable: null, mergeable_state: 'unknown' }));
    expect(unknown).toMatchObject({ canMerge: false, reasons: ['NOT_MERGEABLE_YET'] });
  }, 30_000);

  it('merges only the reviewed head: a stale sha is refused, the right one merges and deletes the branch', async () => {
    const gh = fakeRepo({ pull: pull() });
    const github = await connect(gh);
    await expect(
      github.withClient((o) => mergePull(o, 'me', 'app', 7, { method: 'squash', sha: 'stale00' })),
    ).rejects.toMatchObject({ code: 'REFUSED', details: { code: 'HEAD_CHANGED' } });
    const merged = await github.withClient((o) => mergePull(o, 'me', 'app', 7, { method: 'squash', sha: 'abc123' }));
    expect(merged).toEqual({ merged: true, sha: 'merge999', branchDeleted: true, branchError: null });
    const put = gh.requests.find((r) => r.method === 'PUT');
    expect(put?.body).toMatchObject({ merge_method: 'squash' });
  });

  it('markReadyForReview goes through GraphQL with the node id', async () => {
    const gh = fakeRepo({ pull: pull({ draft: true }) });
    const github = await connect(gh);
    await github.withClient((o) => markReadyForReview(o, 'me', 'app', 7));
    const q = gh.requests.find((r) => r.path === '/graphql');
    expect(q?.body).toMatchObject({ variables: { id: 'PR_node7' } });
  });

  it('never touches an organisation repo', async () => {
    const gh = fakeRepo({ pull: pull() });
    const github = await connect(gh);
    const before = gh.requests.length;
    await expect(github.withClient((o) => getPull(o, 'acme', 'secret', 1))).rejects.toMatchObject({ code: 'ORG_REPO' });
    await expect(
      github.withClient((o) => mergePull(o, 'acme', 'secret', 1, { method: 'squash', sha: 'x' })),
    ).rejects.toMatchObject({ code: 'ORG_REPO' });
    expect(gh.requests.length).toBe(before);
  });
});

// --- against GitHub (opt-in) -------------------------------------------------------------------------------------

const LIVE_TOKEN = process.env.PPM_TEST_GITHUB_TOKEN;
const LIVE_REPO = process.env.PPM_TEST_GITHUB_REPO;

describe.skipIf(!LIVE_TOKEN || !LIVE_REPO)('pulls (GitHub, throwaway repo)', () => {
  it('draft → markReadyForReview → mergeable; a stale sha is refused; the right sha merges and deletes the branch', async () => {
    const [owner = '', name = ''] = (LIVE_REPO ?? '').split('/');
    const { github } = service({ token: LIVE_TOKEN ?? '' });
    await github.refreshRepos();
    expect(github.isAllowed(`${owner}/${name}`)).toBe(true); // a personal repo, never an organisation's
    const branch = `ppm-test-${Date.now()}`;
    await github.withClient(async (o) => {
      const info = await o.request('GET /repos/{owner}/{repo}', { owner, repo: name });
      const base = (info.data as { default_branch: string }).default_branch;
      const ref = await o.request('GET /repos/{owner}/{repo}/git/ref/{ref}', {
        owner,
        repo: name,
        ref: `heads/${base}`,
      });
      const baseSha = (ref.data as { object: { sha: string } }).object.sha;
      await o.request('POST /repos/{owner}/{repo}/git/refs', {
        owner,
        repo: name,
        ref: `refs/heads/${branch}`,
        sha: baseSha,
      });
      await o.request('PUT /repos/{owner}/{repo}/contents/{path}', {
        owner,
        repo: name,
        path: `ppm-test/${branch}.md`,
        message: 'ppm pulls test',
        content: Buffer.from('hello\n').toString('base64'),
        branch,
      });
      const created = await o.request('POST /repos/{owner}/{repo}/pulls', {
        owner,
        repo: name,
        head: branch,
        base,
        title: 'PPM pulls.test.ts',
        draft: true,
      });
      const number = (created.data as { number: number }).number;

      const found = await findPullByHead(o, owner, name, branch);
      expect(found).toMatchObject({ number, draft: true });
      await markReadyForReview(o, owner, name, number);
      const ready = await getMergeReadiness(o, owner, name, number, { retries: 5 });
      expect(ready.pull.draft).toBe(false);
      expect(ready.reasons).not.toContain('DRAFT');

      await expect(
        mergePull(o, owner, name, number, { method: ready.allowedMethods[0] ?? 'merge', sha: baseSha }),
      ).rejects.toBeInstanceOf(MergeRefused);
      const merged = await mergePull(o, owner, name, number, {
        method: ready.allowedMethods[0] ?? 'merge',
        sha: ready.pull.head.sha,
        deleteBranch: true,
      });
      expect(merged.merged).toBe(true);
      expect(merged.branchDeleted).toBe(true);
    });
  }, 120_000);
});
