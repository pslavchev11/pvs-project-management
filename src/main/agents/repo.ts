/** SQL for agent_runs. Rows only: what a worca signal means is mapping.ts, when to act is service.ts. */
import type { DatabaseSync } from 'node:sqlite';
import type { RunProblem, RunState } from '../../shared/agents';
import type { PrState } from '../../shared/workflow/statuses';

export interface AgentRunRow {
  id: string;
  ticket_id: string;
  attempt: number;
  kind: 'new' | 'changes';
  state: RunState;
  pipeline_id: string | null;
  live_run_id: string | null;
  boot_id: string | null;
  tag: string;
  project_dir: string;
  title: string;
  mock: number;
  /** 1: the ticket does not want this run any more, and worca has not confirmed that it stopped. */
  stop_pending: number;
  source_branch: string | null;
  base_sha: string | null;
  step: string | null;
  pause_reason: string | null;
  pause_detail: string | null;
  limit_reset_at: string | null;
  pending_question_json: string | null;
  problem: RunProblem | null;
  error_text: string | null;
  cost_usd: number;
  active_ms: number;
  feature_branch: string | null;
  pr_url: string | null;
  pr_number: number | null;
  pr_state: PrState | null;
  pr_head_sha: string | null;
  pr_json: string | null;
  requested_at: string;
  started_at: string | null;
  ended_at: string | null;
  updated_at: string;
}

const PATCHABLE = [
  'state',
  'pipeline_id',
  'live_run_id',
  'boot_id',
  'project_dir',
  'title',
  'mock',
  'stop_pending',
  'source_branch',
  'base_sha',
  'step',
  'pause_reason',
  'pause_detail',
  'limit_reset_at',
  'pending_question_json',
  'problem',
  'error_text',
  'cost_usd',
  'active_ms',
  'feature_branch',
  'pr_url',
  'pr_number',
  'pr_state',
  'pr_head_sha',
  'pr_json',
  'requested_at',
  'started_at',
  'ended_at',
] as const;
export type AgentRunPatch = Partial<Pick<AgentRunRow, (typeof PATCHABLE)[number]>>;

export type NewAgentRun = Pick<
  AgentRunRow,
  'id' | 'ticket_id' | 'kind' | 'state' | 'tag' | 'project_dir' | 'title' | 'mock'
> &
  AgentRunPatch;

const ACTIVE = "('queued', 'starting', 'running', 'waiting', 'paused', 'interrupted')";

export type AgentRunsRepo = ReturnType<typeof createAgentRunsRepo>;

export function createAgentRunsRepo(db: DatabaseSync, now: () => Date = () => new Date()) {
  const one = (sql: string) => {
    const stmt = db.prepare(sql);
    return (...args: (string | number)[]) => stmt.get(...args) as AgentRunRow | undefined;
  };
  const many = (sql: string) => {
    const stmt = db.prepare(sql);
    return (...args: (string | number)[]) => stmt.all(...args) as unknown as AgentRunRow[];
  };
  const get = one('SELECT * FROM agent_runs WHERE id = ?');
  const nextAttempt = db.prepare('SELECT COALESCE(MAX(attempt), 0) + 1 AS n FROM agent_runs WHERE ticket_id = ?');
  const slots = db.prepare("SELECT COUNT(*) AS n FROM agent_runs WHERE state IN ('starting', 'running', 'waiting')");
  const insert = db.prepare(
    `INSERT INTO agent_runs (id, ticket_id, attempt, kind, state, tag, project_dir, title, mock, requested_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  /** Set `patch`. Returns the row after it, and whether anything really changed (a replayed frame changes nothing). */
  const update = (id: string, patch: AgentRunPatch): { row: AgentRunRow; changed: boolean } => {
    const row = get(id);
    if (!row) throw new Error(`no agent run ${id}`);
    const columns = PATCHABLE.filter((c) => Object.hasOwn(patch, c) && patch[c] !== undefined && patch[c] !== row[c]);
    if (columns.length === 0) return { row, changed: false };
    db.prepare(`UPDATE agent_runs SET ${columns.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(
      ...columns.map((c) => patch[c] as string | number | null),
      now().toISOString(),
      id,
    );
    return { row: get(id) as AgentRunRow, changed: true };
  };

  return {
    get,
    update,

    /** Throws (UNIQUE constraint) when the ticket already has an unfinished run. */
    insert(run: NewAgentRun): AgentRunRow {
      const at = now().toISOString();
      const { n } = nextAttempt.get(run.ticket_id) as { n: number };
      insert.run(run.id, run.ticket_id, n, run.kind, run.state, run.tag, run.project_dir, run.title, run.mock, at, at);
      return update(run.id, run).row;
    },

    active: one(`SELECT * FROM agent_runs WHERE ticket_id = ? AND state IN ${ACTIVE}`),
    latest: one('SELECT * FROM agent_runs WHERE ticket_id = ? ORDER BY attempt DESC LIMIT 1'),
    byPipeline: one('SELECT * FROM agent_runs WHERE pipeline_id = ?'),
    byLiveRun: one('SELECT * FROM agent_runs WHERE live_run_id = ? ORDER BY attempt DESC LIMIT 1'),
    /** The run whose row says which PR the ticket has: the newest one that names a PR. */
    withPr: one('SELECT * FROM agent_runs WHERE ticket_id = ? AND pr_number IS NOT NULL ORDER BY attempt DESC LIMIT 1'),

    forTicket: many('SELECT * FROM agent_runs WHERE ticket_id = ? ORDER BY attempt DESC'),
    allActive: many(`SELECT * FROM agent_runs WHERE state IN ${ACTIVE}`),
    /** Over for PPM, but worca may still be running them. */
    stopPending: many(`SELECT * FROM agent_runs WHERE stop_pending = 1 AND state NOT IN ${ACTIVE}`),
    /** The latest run of every ticket of a space. */
    latestInSpace: many(
      `SELECT r.* FROM agent_runs r JOIN tickets t ON t.id = r.ticket_id
       WHERE t.space_id = ? AND r.attempt = (SELECT MAX(attempt) FROM agent_runs x WHERE x.ticket_id = r.ticket_id)`,
    ),
    /** Queued runs in Ready order (highest card first), so reordering the column changes who goes next. */
    queued: many(
      `SELECT r.* FROM agent_runs r JOIN tickets t ON t.id = r.ticket_id
       WHERE r.state = 'queued' ORDER BY t.rank IS NULL, t.rank, r.requested_at, r.id`,
    ),
    /** Tickets the bridge must keep an eye on: agent route, In progress, whose latest run is already finished. */
    endedInProgress: many(
      `SELECT r.* FROM agent_runs r JOIN tickets t ON t.id = r.ticket_id
       WHERE t.status = 'in_progress' AND t.route = 'agent' AND r.state IN ('stopped', 'error', 'done')
         AND r.attempt = (SELECT MAX(attempt) FROM agent_runs x WHERE x.ticket_id = r.ticket_id)`,
    ),
    /** For each ticket in In review: the run that names its PR. */
    prsInReview: many(
      `SELECT r.* FROM agent_runs r JOIN tickets t ON t.id = r.ticket_id
       WHERE t.status = 'in_review' AND r.pr_number IS NOT NULL
         AND r.attempt = (SELECT MAX(attempt) FROM agent_runs x WHERE x.ticket_id = r.ticket_id AND x.pr_number IS NOT NULL)`,
    ),

    slotsTaken: (): number => (slots.get() as { n: number }).n,
  };
}
