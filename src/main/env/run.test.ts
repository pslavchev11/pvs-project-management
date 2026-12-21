import { describe, expect, it } from 'vitest';
import { cmdLine, firstLine, RunAborted, runFile, spawnCommand, ToolMissing, toolRunner } from './run';

describe('spawnCommand', () => {
  it('runs a Windows .cmd shim through cmd.exe, each argument quoted', () => {
    const c = spawnCommand(
      'C:\\Users\\Jane Doe\\npm\\worca.cmd',
      ['add', '--path', 'C:\\PPM\\repos\\me\\app'],
      'win32',
      {
        ComSpec: 'C:\\Windows\\system32\\cmd.exe',
      },
    );
    expect(c.command).toBe('C:\\Windows\\system32\\cmd.exe');
    expect(c.args.at(-1)).toBe('""C:\\Users\\Jane Doe\\npm\\worca.cmd" "add" "--path" "C:\\PPM\\repos\\me\\app""');
    expect(c.windowsVerbatimArguments).toBe(true);
  });

  it('spawns anything else directly with an argument array', () => {
    expect(spawnCommand('/usr/bin/git', ['clone', 'a b'], 'darwin')).toEqual({
      command: '/usr/bin/git',
      args: ['clone', 'a b'],
      windowsVerbatimArguments: false,
    });
  });

  it('refuses arguments cmd.exe would still interpret', () => {
    expect(() => cmdLine('C:\\w.cmd', ['%PATH%'])).toThrow(/not allowed/);
    expect(() => cmdLine('C:\\w.cmd', ['a"b'])).toThrow(/not allowed/);
  });
});

describe('runFile', () => {
  it('collects output and the exit code', async () => {
    const r = await runFile(process.execPath, [
      '-e',
      'process.stdout.write("hi"); process.stderr.write("oops"); process.exit(3)',
    ]);
    expect(r).toEqual({ code: 3, stdout: 'hi', stderr: 'oops' });
    expect(firstLine(r)).toBe('oops');
  });

  it('streams chunks and can be cancelled', async () => {
    const controller = new AbortController();
    const chunks: string[] = [];
    const run = runFile(process.execPath, ['-e', 'console.log("start"); setInterval(() => {}, 1000)'], {
      signal: controller.signal,
      onStdout: (c) => {
        chunks.push(c);
        controller.abort();
      },
    });
    await expect(run).rejects.toBeInstanceOf(RunAborted);
    expect(chunks.join('')).toContain('start');
  });

  it('a tool that is not on PATH rejects with ToolMissing', async () => {
    await expect(toolRunner('gh', () => null)(['--version'])).rejects.toBeInstanceOf(ToolMissing);
  });
});
