import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_NAMES, type ToolName, type ToolStatus, type ToolsReport } from '../../shared/api';

/** worca 1.22 needs Node 22.19 or newer (its `engines`, and it uses node:sqlite). */
export const MIN_VERSIONS: Partial<Record<ToolName, string>> = { node: '22.19.0' };

export interface ToolEnv {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

/** First `x.y` or `x.y.z` in the text, padded to `x.y.z`. `git version 2.47.1.windows.1` → `2.47.1`. */
export function parseVersion(text: string): string | null {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return m ? `${m[1]}.${m[2]}.${m[3] ?? '0'}` : null;
}

/** Negative if a < b, 0 if equal, positive if a > b. Only `x.y.z` numbers. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const isExecutableFile = (file: string, platform: NodeJS.Platform): boolean => {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * Look `name` up on PATH the way a shell would. On Windows only files with a PATHEXT extension count: npm puts an
 * extension-less sh script next to `worca.cmd`, and that one cannot be run there.
 */
export function findExecutable(name: string, options: ToolEnv & { exists?: (file: string) => boolean } = {}) {
  const { platform = process.platform, env = process.env } = options;
  const exists = options.exists ?? ((file: string) => isExecutableFile(file, platform));
  const delimiter = platform === 'win32' ? ';' : ':';
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const pathValue = env.PATH ?? env.Path ?? '';
  const exts =
    platform === 'win32'
      ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .filter(Boolean)
          .map((e) => e.toLowerCase())
      : [''];
  for (const dir of pathValue.split(delimiter)) {
    if (!dir.trim()) continue;
    for (const ext of exts) {
      const file = join(dir.trim().replace(/^"(.*)"$/, '$1'), name + ext);
      if (exists(file)) return file;
    }
  }
  return null;
}

/**
 * The command and args that run `file --version`. Windows refuses to spawn .cmd/.bat files without a shell, so those
 * go through cmd.exe with the whole line quoted (paths with spaces survive); everything else is spawned directly
 * with an argument array, never a shell string.
 */
export function versionCommand(file: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv = process.env) {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(file)) {
    return {
      command: env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', `""${file}" --version"`],
      windowsVerbatimArguments: true,
    };
  }
  return { command: file, args: ['--version'], windowsVerbatimArguments: false };
}

const runVersion = (file: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv, timeoutMs: number) =>
  new Promise<string>((resolve, reject) => {
    const { command, args, windowsVerbatimArguments } = versionCommand(file, platform, env);
    execFile(
      command,
      args,
      { timeout: timeoutMs, encoding: 'utf8', windowsHide: true, windowsVerbatimArguments, env },
      (error, stdout, stderr) => (error ? reject(error) : resolve(`${stdout}\n${stderr}`)),
    );
  });

export interface CheckToolsOptions extends ToolEnv {
  timeoutMs?: number;
  /** Injected in tests. */
  find?: (name: ToolName) => string | null;
  version?: (file: string) => Promise<string>;
  now?: () => Date;
}

export async function checkTool(name: ToolName, options: CheckToolsOptions = {}): Promise<ToolStatus> {
  const { platform = process.platform, env = process.env, timeoutMs = 10_000 } = options;
  const find = options.find ?? ((n: ToolName) => findExecutable(n, { platform, env }));
  const version = options.version ?? ((file: string) => runVersion(file, platform, env, timeoutMs));
  const minVersion = MIN_VERSIONS[name] ?? null;
  const base = { name, minVersion };

  const file = find(name);
  if (!file) return { ...base, status: 'missing', path: null, version: null, message: null };

  let output: string;
  try {
    output = await version(file);
  } catch (e) {
    return { ...base, status: 'error', path: file, version: null, message: e instanceof Error ? e.message : String(e) };
  }
  const parsed = parseVersion(output);
  if (!parsed) {
    return {
      ...base,
      status: 'error',
      path: file,
      version: null,
      message: `no version in: ${output.trim().slice(0, 200)}`,
    };
  }
  if (minVersion && compareVersions(parsed, minVersion) < 0) {
    return { ...base, status: 'too-old', path: file, version: parsed, message: `needs ${minVersion} or newer` };
  }
  return { ...base, status: 'ok', path: file, version: parsed, message: null };
}

/** Locate git, gh, worca, claude and node on PATH and record their versions. Run after loadShellPath. */
export async function checkTools(options: CheckToolsOptions = {}): Promise<ToolsReport> {
  const tools = await Promise.all(TOOL_NAMES.map((name) => checkTool(name, options)));
  const node = tools.find((t) => t.name === 'node');
  return {
    tools,
    worcaCanRun: node?.status === 'ok',
    checkedAt: (options.now ?? (() => new Date()))().toISOString(),
  };
}
