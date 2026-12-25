import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/client';
import type { RunResult, ToolRunner } from '../../src/main/env/run';
import { ToolMissing } from '../../src/main/env/run';
import { EtagCache, rateLimitReset, repoOfPath } from '../../src/main/github/client';
import { createRepoCache } from '../../src/main/github/repos';
import { createGitHubService } from '../../src/main/github/service';
import {
  createPatStore,
  createTokenProvider,
  looksLikeToken,
  PatRefused,
  redact,
  type SafeStorageLike,
} from '../../src/main/github/token';
import type { Logger } from '../../src/main/log';
import { PpmFailure } from '../../src/shared/result';
import { apiRepo, fakeGitHub } from './fake-github';

const BASE = 'https://api.github.test';
const GHO = `gho_${'a'.repeat(36)}`;
const GHP = `ghp_${'b'.repeat(36)}`;

const lines: string[] = [];
const log: Logger = {
  file: '',
  debug: (m) => lines.push(m),
  info: (m) => lines.push(m),
  warn: (m) => lines.push(m),
  error: (m) => lines.push(m),
};

const fakeSafeStorage = (available = true, backend = 'gnome_libsecret'): SafeStorageLike => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('base64')}`),
  decryptString: (b) => Buffer.from(b.toString().slice(4), 'base64').toString(),
  getSelectedStorageBackend: () => backend,
});

const ghRunner =
  (answer: Partial<RunResult> | 'missing'): ToolRunner =>
  async () => {
    if (answer === 'missing') throw new ToolMissing('gh');
    return { code: 0, stdout: '', stderr: '', ...answer };
  };

let dir: string;
let dbs: ReturnType<typeof openDatabase>[];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm github-'));
  dbs = [];
  lines.length = 0;
});
afterEach(() => {
  for (const d of dbs) if (d.db.isOpen) d.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const openDb = () => {
  const d = openDatabase(path.join(dir, 'ppm.db'));
  dbs.push(d);
  return d.db;
};

describe('token', () => {
  it('prefers gh, falls back to the stored PAT, and stores only ciphertext', async () => {
    const pat = createPatStore({ file: path.join(dir, 'pat.bin'), safeStorage: fakeSafeStorage(), platform: 'darwin' });
    pat.save(`  ${GHP}\n`);
    const raw = fs.readFileSync(path.join(dir, 'pat.bin'), 'utf8');
    expect(raw).not.toContain(GHP);

    const viaGh = createTokenProvider({ gh: ghRunner({ stdout: `${GHO}\n` }), pat });
    expect(await viaGh.getToken()).toEqual({ token: GHO, source: 'gh' });

    const signedOut = createTokenProvider({ gh: ghRunner({ code: 1, stderr: 'not logged in' }), pat });
    expect(await signedOut.getToken()).toEqual({ token: GHP, source: 'pat' });

    const noGh = createTokenProvider({ gh: ghRunner('missing'), pat });
    expect(await noGh.getToken()).toEqual({ token: GHP, source: 'pat' });
    expect(await noGh.ghStatus()).toEqual({ ok: false, missing: true, message: null });

    pat.clear();
    expect(await noGh.getToken()).toBeNull();
  });

  it('a gh that hangs or fails to start falls back to the stored PAT instead of failing', async () => {
    const pat = createPatStore({ file: path.join(dir, 'pat.bin'), safeStorage: fakeSafeStorage(), platform: 'darwin' });
    pat.save(GHP);
    const warned: string[] = [];
    const hung = createTokenProvider({
      gh: () => Promise.reject(new Error('gh auth token --hostname github.com timed out after 15000 ms')),
      pat,
      log: { warn: (m: string) => void warned.push(m) },
    });
    expect(await hung.getToken()).toEqual({ token: GHP, source: 'pat' });
    expect(warned).toEqual(['gh auth token failed']);
  });

  it('refuses to store a PAT without real encryption, and refuses things that are not tokens', () => {
    const file = path.join(dir, 'pat.bin');
    expect(() => createPatStore({ file, safeStorage: fakeSafeStorage(false) }).save(GHP)).toThrow(PatRefused);
    const linux = createPatStore({ file, safeStorage: fakeSafeStorage(true, 'basic_text'), platform: 'linux' });
    expect(() => linux.save(GHP)).toThrow(/keyring/);
    const ok = createPatStore({ file, safeStorage: fakeSafeStorage(), platform: 'linux' });
    expect(() => ok.save('hello')).toThrow(/does not look like/);
    expect(fs.existsSync(file)).toBe(false);
    expect(looksLikeToken(`github_pat_${'c'.repeat(50)}`)).toBe(true);
  });

  it('redacts token-shaped text', () => {
    expect(redact(`token ${GHO} and ${GHP}`)).toBe('token gho_*** and ghp_***');
  });
});

describe('client helpers', () => {
  it('repoOfPath finds owner/repo only in /repos paths', () => {
    expect(repoOfPath('https://api.github.com/repos/me/app/pulls?state=all')).toBe('me/app');
    expect(repoOfPath('/repos/me/app')).toBe('me/app');
    expect(repoOfPath('https://api.github.com/user/repos?page=2')).toBeNull();
    expect(repoOfPath('/graphql')).toBeNull();
  });

  it('rateLimitReset reads x-ratelimit-reset or retry-after', async () => {
    const { RequestError } = await import('@octokit/request-error');
    const e = new RequestError('limit', 403, {
      request: { method: 'GET', url: '/user', headers: {} },
      response: {
        status: 403,
        url: '/user',
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' },
        data: null,
      },
    });
    expect(rateLimitReset(e)).toBe(new Date(1_800_000_000_000).toISOString());
    const other = new RequestError('nope', 403, {
      request: { method: 'GET', url: '/user', headers: {} },
      response: { status: 403, url: '/user', headers: { 'x-ratelimit-remaining': '4000' }, data: null },
    });
    expect(rateLimitReset(other)).toBeNull();
  });
});

describe('GitHub service', () => {
  const setup = (routes: Parameters<typeof fakeGitHub>[0], token: string | null = GHO) => {
    const gh = fakeGitHub(routes);
    const cache = createRepoCache(openDb());
    const pat = createPatStore({ file: path.join(dir, 'pat.bin'), safeStorage: fakeSafeStorage() });
    const tokens = createTokenProvider({ gh: ghRunner(token ? { stdout: token } : { code: 1 }), pat });
    const service = createGitHubService({
      tokens,
      cache,
      etags: new EtagCache(),
      log,
      fetch: gh.fetch,
      baseUrl: BASE,
      retries: 0,
    });
    return { gh, cache, service };
  };

  const mine = apiRepo('me/app');
  const collab = apiRepo('friend/tool', { permissions: { push: false } });
  const orgRepo = apiRepo('acme/secret', { ownerType: 'Organization' });
  const page2 = apiRepo('me/old', { archived: true });

  const repoRoutes = () => ({
    'GET /user/repos': (req: { path: string }) =>
      req.path.includes('page=2')
        ? { body: [page2] }
        : { body: [mine, orgRepo, collab], headers: { link: `<${BASE}/user/repos?page=2>; rel="next"` } },
  });

  it('lists personal repos only, asks without organization_member, and pages through', async () => {
    const { gh, service } = setup(repoRoutes());
    const result = await service.refreshRepos();
    expect(result.repos.map((r) => r.full_name).sort()).toEqual(['friend/tool', 'me/app', 'me/old']);
    expect(result.repos.find((r) => r.full_name === 'friend/tool')?.can_push).toBe(0);
    expect(result.repos.find((r) => r.full_name === 'me/old')?.archived).toBe(1);
    const first = gh.requests[0];
    expect(first?.path).toContain('affiliation=owner%2Ccollaborator');
    expect(first?.path).not.toContain('organization');
    expect(gh.requests.some((r) => r.path.startsWith('/user/orgs'))).toBe(false);
    expect(result.notModified).toBe(false);
  });

  it('answers a second refresh from ETags (304s), and logs them', async () => {
    const { gh, service } = setup(repoRoutes());
    await service.refreshRepos();
    const second = await service.refreshRepos();
    expect(second.notModified).toBe(true);
    expect(second.repos).toHaveLength(3);
    const repeat = gh.requests.slice(2);
    expect(repeat.every((r) => r.headers['if-none-match'])).toBe(true);
    expect(lines.filter((l) => l.includes('304 (etag)'))).toHaveLength(2);
  });

  it('keys on the repo id: a rename updates the row, a vanished repo leaves the cache', async () => {
    let listed = [mine, collab];
    const { service, cache } = setup({ 'GET /user/repos': () => ({ body: listed }) });
    await service.refreshRepos();
    listed = [{ ...mine, full_name: 'me/app-renamed', name: 'app-renamed' }];
    await service.refreshRepos();
    expect(cache.list().map((r) => [r.id, r.full_name])).toEqual([[mine.id, 'me/app-renamed']]);
  });

  it('refuses any request for an organisation repo, or any repo not in the cache, without sending it', async () => {
    const { gh, service } = setup({
      ...repoRoutes(),
      'GET /repos/acme/secret': () => ({ body: orgRepo }),
      'GET /repos/me/app': () => ({ body: mine }),
    });
    await service.refreshRepos();
    const sent = gh.requests.length;
    await expect(service.fetchRepo('acme/secret')).rejects.toMatchObject({ code: 'ORG_REPO' });
    await expect(service.fetchRepo('someone/else')).rejects.toMatchObject({ code: 'ORG_REPO' });
    expect(gh.requests.length).toBe(sent);
    await expect(service.fetchRepo('me/app')).resolves.toMatchObject({ id: mine.id });
  });

  it('status: login, source and scopes; never the token', async () => {
    const { service } = setup({
      'GET /user': () => ({ body: { login: 'me' }, headers: { 'x-oauth-scopes': 'repo, workflow' } }),
    });
    const status = await service.status();
    expect(status).toMatchObject({ connected: true, login: 'me', source: 'gh', scopes: ['repo', 'workflow'] });
    expect(JSON.stringify(status)).not.toContain(GHO);
    expect(lines.join('\n')).not.toContain(GHO);
  });

  it('without a token: NOT_CONNECTED with the command to run', async () => {
    const { service } = setup({}, null);
    expect((await service.status()).problem).toBe('NO_TOKEN');
    await expect(service.refreshRepos()).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof PpmFailure && e.code === 'NOT_CONNECTED' && JSON.stringify(e.details).includes('gh auth login'),
    );
  });

  it('a rate limit fails at once with the reset time; it does not loop', async () => {
    const { gh, service } = setup({
      'GET /user/repos': () => ({
        status: 403,
        body: { message: 'API rate limit exceeded' },
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' },
      }),
    });
    await expect(service.refreshRepos()).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      details: { resetAt: new Date(1_800_000_000_000).toISOString() },
    });
    expect(gh.requests).toHaveLength(1);
  });
});
