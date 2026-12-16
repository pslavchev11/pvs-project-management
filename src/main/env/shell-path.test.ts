import { describe, expect, it } from 'vitest';
import { extractMarkedPath, loadShellPath, mergePath } from './shell-path';

describe('mergePath', () => {
  it('puts the shell entries first, keeps the rest, drops duplicates and empty entries', () => {
    expect(mergePath('/opt/homebrew/bin:/usr/bin', '/usr/bin:/bin::', ':')).toBe('/opt/homebrew/bin:/usr/bin:/bin');
  });
});

describe('extractMarkedPath', () => {
  it('ignores banners an interactive shell prints around the value', () => {
    expect(extractMarkedPath('Welcome!\n__PPM_PATH__/a:/b__PPM_PATH__\nbye')).toBe('/a:/b');
    expect(extractMarkedPath('no markers')).toBeNull();
    expect(extractMarkedPath('__PPM_PATH____PPM_PATH__')).toBeNull();
  });
});

describe('loadShellPath', () => {
  it('does nothing on Windows', async () => {
    const env = { PATH: 'C:\\x' };
    expect(await loadShellPath({ platform: 'win32', env })).toEqual({ status: 'skipped', reason: 'windows' });
    expect(env.PATH).toBe('C:\\x');
  });

  it("merges the login shell's PATH into env.PATH on macOS", async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin', SHELL: '/bin/zsh' };
    const calls: [string, string[], number][] = [];
    const result = await loadShellPath({
      platform: 'darwin',
      env,
      run: async (shell, args, timeout) => {
        calls.push([shell, args, timeout]);
        return 'motd\n__PPM_PATH__/Users/me/.nvm/versions/node/v22.19.0/bin:/opt/homebrew/bin:/usr/bin__PPM_PATH__';
      },
    });
    expect(calls[0]?.[0]).toBe('/bin/zsh');
    expect(calls[0]?.[1][0]).toBe('-ilc');
    expect(calls[0]?.[2]).toBe(3000);
    expect(result).toEqual({ status: 'merged', shell: '/bin/zsh', added: 2 });
    expect(env.PATH).toBe('/Users/me/.nvm/versions/node/v22.19.0/bin:/opt/homebrew/bin:/usr/bin:/bin');
  });

  it('keeps the old PATH when the shell fails or times out', async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    const result = await loadShellPath({
      platform: 'linux',
      env,
      run: async () => {
        throw new Error('timed out');
      },
    });
    expect(result).toEqual({ status: 'failed', shell: '/bin/sh', reason: 'timed out' });
    expect(env.PATH).toBe('/usr/bin');
  });
});
