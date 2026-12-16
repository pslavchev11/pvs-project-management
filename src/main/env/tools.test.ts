import { describe, expect, it } from 'vitest';
import { checkTool, checkTools, compareVersions, findExecutable, parseVersion, versionCommand } from './tools';

describe('parseVersion', () => {
  it.each([
    ['git version 2.47.1.windows.1', '2.47.1'],
    ['gh version 2.63.0 (2024-11-27)\nhttps://github.com/cli/cli/releases/tag/v2.63.0', '2.63.0'],
    ['v22.19.0', '22.19.0'],
    ['2.1.334 (Claude Code)', '2.1.334'],
    ['worca 1.22', '1.22.0'],
    ['nothing here', null],
  ])('%s → %s', (text, expected) => expect(parseVersion(text)).toBe(expected));
});

describe('compareVersions', () => {
  it('compares numerically, not as strings', () => {
    expect(compareVersions('22.9.0', '22.19.0')).toBeLessThan(0);
    expect(compareVersions('22.19.0', '22.19.0')).toBe(0);
    expect(compareVersions('24.0.0', '22.19.0')).toBeGreaterThan(0);
  });
});

describe('findExecutable', () => {
  it('Windows: uses PATHEXT, skips the extension-less npm sh shim, keeps spaces in paths', () => {
    const files = new Set([
      'C:\\nvm4w\\nodejs\\worca',
      'C:\\nvm4w\\nodejs\\worca.cmd',
      'C:\\Program Files\\Git\\cmd\\git.exe',
    ]);
    const env = { PATH: 'C:\\Program Files\\Git\\cmd;;C:\\nvm4w\\nodejs', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
    const exists = (f: string) => files.has(f);
    expect(findExecutable('worca', { platform: 'win32', env, exists })).toBe('C:\\nvm4w\\nodejs\\worca.cmd');
    expect(findExecutable('git', { platform: 'win32', env, exists })).toBe('C:\\Program Files\\Git\\cmd\\git.exe');
    expect(findExecutable('gh', { platform: 'win32', env, exists })).toBeNull();
  });

  it('POSIX: first match on PATH wins', () => {
    const files = new Set(['/usr/bin/git', '/opt/homebrew/bin/git']);
    const env = { PATH: '/opt/homebrew/bin:/usr/bin' };
    expect(findExecutable('git', { platform: 'darwin', env, exists: (f) => files.has(f) })).toBe(
      '/opt/homebrew/bin/git',
    );
  });
});

describe('versionCommand', () => {
  it('runs .cmd shims through cmd.exe with the path quoted', () => {
    const c = versionCommand('C:\\Users\\Jane Doe\\npm\\worca.cmd', 'win32', {
      ComSpec: 'C:\\Windows\\system32\\cmd.exe',
    });
    expect(c).toEqual({
      command: 'C:\\Windows\\system32\\cmd.exe',
      args: ['/d', '/s', '/c', '""C:\\Users\\Jane Doe\\npm\\worca.cmd" --version"'],
      windowsVerbatimArguments: true,
    });
  });

  it('spawns executables directly with an argument array', () => {
    expect(versionCommand('C:\\Program Files\\Git\\cmd\\git.exe', 'win32')).toEqual({
      command: 'C:\\Program Files\\Git\\cmd\\git.exe',
      args: ['--version'],
      windowsVerbatimArguments: false,
    });
    expect(versionCommand('/usr/bin/git', 'linux').args).toEqual(['--version']);
  });
});

describe('checkTool / checkTools', () => {
  const versions: Record<string, string> = {
    '/bin/git': 'git version 2.47.1',
    '/bin/gh': 'gh version 2.63.0',
    '/bin/node': 'v22.18.0',
    '/bin/claude': 'garbage',
  };
  const opts = {
    find: (n: string) => (n === 'worca' ? null : `/bin/${n}`),
    version: async (file: string) => {
      const v = versions[file];
      if (v === undefined) throw new Error(`spawn ${file} ENOENT`);
      return v;
    },
    now: () => new Date('2026-12-16T10:00:00.000Z'),
  };

  it('reports missing, ok, too-old and error', async () => {
    const report = await checkTools(opts);
    const by = Object.fromEntries(report.tools.map((t) => [t.name, t]));
    expect(by.git).toMatchObject({ status: 'ok', version: '2.47.1', path: '/bin/git' });
    expect(by.worca).toMatchObject({ status: 'missing', path: null, version: null });
    expect(by.claude).toMatchObject({ status: 'error', version: null });
    expect(by.node).toMatchObject({ status: 'too-old', version: '22.18.0', minVersion: '22.19.0' });
    expect(report.worcaCanRun).toBe(false);
    expect(report.checkedAt).toBe('2026-12-16T10:00:00.000Z');
    expect(report.tools.map((t) => t.name)).toEqual(['git', 'gh', 'worca', 'claude', 'node']);
  });

  it('node 22.19 is enough for worca', async () => {
    const node = await checkTool('node', { ...opts, version: async () => 'v22.19.0' });
    expect(node.status).toBe('ok');
  });

  it('a --version that fails is an error, not a crash', async () => {
    const gh = await checkTool('gh', {
      find: () => '/bin/gh',
      version: async () => Promise.reject(new Error('timeout')),
    });
    expect(gh).toMatchObject({ status: 'error', message: 'timeout', path: '/bin/gh' });
  });
});
