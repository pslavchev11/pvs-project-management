-- 0002_tickets: spaces, systems, tickets and the append-only ticket event log (PLAN-ticket-workflow-engine).

CREATE TABLE spaces (
  id          TEXT PRIMARY KEY NOT NULL,
  key         TEXT NOT NULL UNIQUE CHECK (key GLOB '[A-Z]*' AND key NOT GLOB '*[^A-Z0-9]*' AND length(key) BETWEEN 2 AND 6),
  name        TEXT NOT NULL,
  -- Ticket numbers come from here, never from MAX(number) + 1, so a number is never reused.
  next_number INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL
) STRICT;

-- Minimal: PLAN-github-systems adds the GitHub, clone and worca columns in its own migration.
CREATE TABLE systems (
  id         TEXT PRIMARY KEY NOT NULL,
  space_id   TEXT NOT NULL REFERENCES spaces(id),
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (space_id, name)
) STRICT;

CREATE TABLE tickets (
  id                  TEXT PRIMARY KEY NOT NULL,           -- uuid
  space_id            TEXT NOT NULL REFERENCES spaces(id),
  number              INTEGER NOT NULL,                    -- key = spaces.key || '-' || number
  title               TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description_md      TEXT NOT NULL DEFAULT '',
  type                TEXT NOT NULL CHECK (type IN ('feature', 'bug', 'improvement', 'chore')),
  status              TEXT NOT NULL,
  route               TEXT NOT NULL CHECK (route IN ('agent', 'person')),
  system_id           TEXT REFERENCES systems(id),
  requester           TEXT NOT NULL,
  owner               TEXT,
  rank                TEXT,                                -- fractional index; only used in backlog/ready
  agent_ask_questions INTEGER NOT NULL DEFAULT 1 CHECK (agent_ask_questions IN (0, 1)),
  agent_pr_mode       TEXT NOT NULL DEFAULT 'ready' CHECK (agent_pr_mode IN ('draft', 'ready')),
  version             INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  UNIQUE (space_id, number)
) STRICT;
CREATE INDEX tickets_board ON tickets(space_id, status, rank);

CREATE TABLE ticket_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id    TEXT NOT NULL REFERENCES tickets(id),
  at           TEXT NOT NULL,
  actor_kind   TEXT NOT NULL,
  actor        TEXT NOT NULL,
  role         TEXT,
  action       TEXT NOT NULL,
  from_status  TEXT,
  to_status    TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json))
) STRICT;
CREATE INDEX ticket_events_ticket ON ticket_events(ticket_id, id);

-- The event log is append-only: ticket history and the weekly report read it.
CREATE TRIGGER ticket_events_no_update BEFORE UPDATE ON ticket_events
BEGIN
  SELECT RAISE(ABORT, 'ticket_events is append-only');
END;
CREATE TRIGGER ticket_events_no_delete BEFORE DELETE ON ticket_events
BEGIN
  SELECT RAISE(ABORT, 'ticket_events is append-only');
END;
