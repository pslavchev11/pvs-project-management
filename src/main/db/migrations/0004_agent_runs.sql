-- 0004_agent_runs: one row per worca run PPM asked for (PLAN-worca-bridge). A resume keeps its row: the pipeline is
-- the same, only live_run_id changes.

CREATE TABLE agent_runs (
  id                    TEXT PRIMARY KEY NOT NULL,
  ticket_id             TEXT NOT NULL REFERENCES tickets(id),
  attempt               INTEGER NOT NULL,
  -- new: a branch and a PR of its own. changes: works on the open PR's branch and pushes to that PR.
  kind                  TEXT NOT NULL DEFAULT 'new' CHECK (kind IN ('new', 'changes')),
  state                 TEXT NOT NULL CHECK (state IN
    ('queued', 'starting', 'running', 'waiting', 'paused', 'interrupted', 'stopped', 'error', 'done')),
  pipeline_id           TEXT UNIQUE,        -- worca's durable id; null until the first state frame that carries it
  live_run_id           TEXT,               -- worca's id for the run in its current process; changes on every resume
  boot_id               TEXT,               -- the worca server boot live_run_id belongs to
  tag                   TEXT NOT NULL,      -- ppm-ticket:TRV-12 (worca stores the value lower-cased)
  project_dir           TEXT NOT NULL,
  title                 TEXT NOT NULL,
  mock                  INTEGER NOT NULL DEFAULT 0 CHECK (mock IN (0, 1)),
  source_branch         TEXT,               -- changes: the PR's head branch
  base_sha              TEXT,               -- changes: the PR's head before the run
  step                  TEXT,
  pause_reason          TEXT,
  pause_detail          TEXT,
  limit_reset_at        TEXT,
  pending_question_json TEXT CHECK (pending_question_json IS NULL OR json_valid(pending_question_json)),
  -- Why a person is needed, as a code (src/shared/agents.ts); error_text is the tool's own message.
  problem               TEXT,
  error_text            TEXT,
  cost_usd              REAL NOT NULL DEFAULT 0,
  active_ms             INTEGER NOT NULL DEFAULT 0,
  feature_branch        TEXT,
  pr_url                TEXT,
  pr_number             INTEGER,
  pr_state              TEXT CHECK (pr_state IS NULL OR pr_state IN ('open', 'closed', 'merged')),
  pr_head_sha           TEXT,               -- the PR's head right after this run
  pr_json               TEXT CHECK (pr_json IS NULL OR json_valid(pr_json)),   -- the last PrSummary read
  requested_at          TEXT NOT NULL,
  started_at            TEXT,
  ended_at              TEXT,
  updated_at            TEXT NOT NULL,
  UNIQUE (ticket_id, attempt)
) STRICT;

-- At most one unfinished run per ticket: the database itself refuses a double start.
CREATE UNIQUE INDEX agent_runs_one_active ON agent_runs(ticket_id)
  WHERE state IN ('queued', 'starting', 'running', 'waiting', 'paused', 'interrupted');
CREATE INDEX agent_runs_live ON agent_runs(live_run_id);
