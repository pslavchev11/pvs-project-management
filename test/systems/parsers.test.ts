import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSshHostResolver, nearestExisting, parseCloneProgress, samePath } from '../../src/main/systems/git';
import { parseHealth } from '../../src/main/systems/rows';
import { parseWorcaList } from '../../src/main/worca/cli';
import { githubFullNameFromUrl, sshRemote, worcaNameFor } from '../../src/shared/systems';

describe('githubFullNameFromUrl', () => {
  it.each([
    ['https://github.com/Me/App.git', 'me/app'],
    ['https://github.com/me/app', 'me/app'],
    ['https://x-access-token@github.com/me/app.git', 'me/app'],
    ['git@github.com:me/app.git', 'me/app'],
    ['ssh://git@github.com/me/app.git', 'me/app'],
    ['ssh://git@github.com:22/me/app', 'me/app'],
    ['https://gitlab.com/me/app.git', null],
    ['https://github.com/me', null],
  ])('%s → %s', (url, expected) => expect(githubFullNameFromUrl(url)).toBe(expected));

  it('worca names are owner-repo', () => expect(worcaNameFor('me/app')).toBe('me-app'));
});

describe('SSH host aliases', () => {
  it.each([
    ['git@github-work:Me/App.git', { host: 'github-work', fullName: 'me/app' }],
    ['ssh://git@github-work/me/app', { host: 'github-work', fullName: 'me/app' }],
    ['ssh://git@gh.alias:2222/me/app.git', { host: 'gh.alias', fullName: 'me/app' }],
    ['https://github.com/me/app.git', null],
    ['git@github-work:me', null],
  ])('%s', (url, expected) => expect(sshRemote(url)).toEqual(expected));

  it('ssh -G resolves an alias, once, and never passes anything but a bare host name', async () => {
    const calls: (readonly string[])[] = [];
    const resolve = createSshHostResolver(async (args) => {
      calls.push(args);
      return { code: 0, stdout: 'user git\nhostname github.com\nport 22\n', stderr: '' };
    });
    expect(await resolve('github-work')).toBe('github.com');
    expect(await resolve('github-work')).toBe('github.com');
    expect(await resolve('-oProxyCommand=calc')).toBeNull();
    expect(calls).toEqual([['-G', 'github-work']]);
    const broken = createSshHostResolver(() => Promise.reject(new Error('ssh was not found on PATH')));
    expect(await broken('github-work')).toBeNull();
  });
});

describe('parseWorcaList', () => {
  it('reads name<TAB>path lines, the [missing] flag and colour codes', () => {
    const out = 'me-app\tC:\\PPM\\repos\\me\\app\napi\t/home/me/api\t\u001b[90m[missing]\u001b[39m\n';
    expect(parseWorcaList(out)).toEqual([
      { name: 'me-app', path: 'C:\\PPM\\repos\\me\\app', missing: false },
      { name: 'api', path: '/home/me/api', missing: true },
    ]);
    expect(parseWorcaList('No projects registered. Use `worca add` to register one.\n')).toEqual([]);
  });
});

describe('parseCloneProgress', () => {
  it('takes the last percentage git printed', () => {
    expect(parseCloneProgress('remote: Counting objects:  50% (5/10)\rReceiving objects:  12% (1/8)\r')).toEqual({
      phase: 'Receiving objects',
      percent: 12,
    });
    expect(parseCloneProgress('Cloning into ...\n')).toBeNull();
  });
});

describe('paths', () => {
  it('samePath sees through a link to the folder', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm-link-'));
    try {
      fs.mkdirSync(path.join(dir, 'real'));
      fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'), 'junction');
      expect(samePath(path.join(dir, 'link'), path.join(dir, 'real'))).toBe(true);
      expect(samePath(path.join(dir, 'link'), dir)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('samePath ignores case on Windows and trailing separators', () => {
    expect(samePath('C:\\Repos\\App\\', 'c:\\repos\\app', 'win32')).toBe(true);
    expect(samePath('/a/App', '/a/app', 'linux')).toBe(false);
  });
  it('nearestExisting walks up to a folder that exists', () => {
    const home = path.resolve('/home');
    const exists = (p: string) => p === home || p === path.resolve('/');
    expect(nearestExisting(path.join(home, 'me', 'PPM', 'repos'), exists)).toBe(home);
  });
});

describe('parseHealth', () => {
  it('never checked → null; reasons filtered to known codes; ready only without reasons', () => {
    expect(parseHealth('{}')).toBeNull();
    expect(parseHealth('nonsense')).toBeNull();
    expect(
      parseHealth('{"ready":false,"reasons":["EMPTY_REPO","WHAT"],"checkedAt":"2026-12-21T00:00:00.000Z"}'),
    ).toEqual({
      ready: false,
      reason: 'EMPTY_REPO',
      reasons: ['EMPTY_REPO'],
      checkedAt: '2026-12-21T00:00:00.000Z',
    });
    expect(parseHealth('{"ready":true,"reasons":["NO_PUSH"],"checkedAt":"x"}')?.ready).toBe(false);
  });
});
