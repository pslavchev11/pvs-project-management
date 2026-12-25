-- 0005_agent_run_stops: a run the ticket no longer wants, until worca has really stopped it. On a run that is still
-- starting it means "stop it as soon as worca names it"; on a stopped one, that worca has not confirmed the stop.
ALTER TABLE agent_runs ADD COLUMN stop_pending INTEGER NOT NULL DEFAULT 0 CHECK (stop_pending IN (0, 1));
