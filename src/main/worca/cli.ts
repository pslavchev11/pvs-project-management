/**
 * The worca CLI, as PPM calls it. Shared with the bridge (PLAN-worca-bridge). The environment passes through as is,
 * WORCA_HOME included: a private worca home also needs HOME/USERPROFILE pointed at the same base
 * (docs/worca-contract.md, row 4), and that is the caller's business, not this file's.
 */
import { TAG_KEY } from '../../shared/agents';
import { firstLine, type RunOptions, type RunResult, type ToolRunner } from '../env/run';
import { type ListedRun, ListedRunSchema, parseContract, RunDetailSchema } from './contract';

export interface WorcaProject {
  name: string;
  path: string;
  /** `worca list` flags projects whose folder is gone. */
  missing: boolean;
}

export class WorcaFailed extends Error {
  readonly result: RunResult;
  constructor(what: string, result: RunResult) {
    super(`worca ${what} failed: ${firstLine(result)}`);
    this.name = 'WorcaFailed';
    this.result = result;
  }
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** `worca list`: one `name<TAB>path[<TAB>[missing]]` line per project, or a sentence when there are none. */
export function parseWorcaList(stdout: string): WorcaProject[] {
  const out: WorcaProject[] = [];
  for (const raw of stdout.replace(ANSI, '').split(/\r?\n/)) {
    const parts = raw.split('\t');
    if (parts.length < 2) continue;
    const [name = '', p = '', flag = ''] = parts;
    if (!name.trim() || !p.trim()) continue;
    out.push({ name: name.trim(), path: p.trim(), missing: flag.trim() === '[missing]' });
  }
  return out;
}

export interface WorcaCli {
  run(args: readonly string[], options?: RunOptions & { json?: boolean }): Promise<RunResult & { json?: unknown }>;
  listProjects(): Promise<WorcaProject[]>;
  /** `worca add <name> --path <dir>`. Throws WorcaFailed with worca's message (duplicate name, nested repo, …). */
  addProject(name: string, dir: string): Promise<void>;
  /** Every run PPM ever tagged, newest first, read from worca's database: works with the server stopped. */
  runsByTag(): Promise<ListedRun[]>;
  /** The run's page in worca's own UI; null when the server is stopped. */
  runUrl(pipelineId: string): Promise<string | null>;
}

export function createWorcaCli(worca: ToolRunner): WorcaCli {
  const run: WorcaCli['run'] = async (args, options = {}) => {
    const { json, ...rest } = options;
    const r = await worca(json ? [...args, '--json'] : args, { timeoutMs: 60_000, ...rest });
    if (!json || r.code !== 0) return r;
    try {
      return { ...r, json: JSON.parse(r.stdout) as unknown };
    } catch {
      return r;
    }
  };
  return {
    run,
    async listProjects() {
      const r = await run(['list']);
      if (r.code !== 0) throw new WorcaFailed('list', r);
      return parseWorcaList(r.stdout);
    },
    async addProject(name, dir) {
      const r = await run(['add', name, '--path', dir]);
      if (r.code !== 0) throw new WorcaFailed('add', r);
    },
    async runsByTag() {
      const r = await run(['runs', '--tag', TAG_KEY], { json: true });
      if (r.code !== 0 || r.json === undefined) throw new WorcaFailed('runs', r);
      return parseContract('list of runs', ListedRunSchema.array(), r.json);
    },
    async runUrl(pipelineId) {
      const r = await run(['runs', pipelineId], { json: true });
      if (r.code !== 0 || r.json === undefined) throw new WorcaFailed('runs', r);
      return parseContract('run', RunDetailSchema, r.json).uiUrl;
    },
  };
}
