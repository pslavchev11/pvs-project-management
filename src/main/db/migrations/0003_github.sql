-- 0003_github: the GitHub repo cache and the clone / worca / health columns of systems (PLAN-github-systems).

-- What the token can see, personal repos only: rows whose owner is an organisation are never written here.
CREATE TABLE github_repos (
  id               INTEGER PRIMARY KEY NOT NULL,   -- GitHub repo id: stable across renames and transfers
  full_name        TEXT NOT NULL,                  -- owner/name, a label only
  owner            TEXT NOT NULL,
  name             TEXT NOT NULL,
  private          INTEGER NOT NULL CHECK (private IN (0, 1)),
  fork             INTEGER NOT NULL CHECK (fork IN (0, 1)),
  archived         INTEGER NOT NULL CHECK (archived IN (0, 1)),
  default_branch   TEXT,
  size_kb          INTEGER,
  can_push         INTEGER NOT NULL CHECK (can_push IN (0, 1)),
  html_url         TEXT NOT NULL,
  pushed_at        TEXT,
  fetched_at       TEXT NOT NULL,
  -- Forks: the parent's owner/name, from GET /repos/{o}/{r} when the repo becomes a system. A label only.
  parent_full_name TEXT
) STRICT;
CREATE INDEX github_repos_full_name ON github_repos(full_name COLLATE NOCASE);

ALTER TABLE systems ADD COLUMN github_repo_id INTEGER;
ALTER TABLE systems ADD COLUMN full_name TEXT;                                   -- last known owner/repo
ALTER TABLE systems ADD COLUMN local_path TEXT;
-- Whether PPM cloned local_path itself. A reused folder is only ever read (origin, HEAD), never changed or deleted.
ALTER TABLE systems ADD COLUMN cloned_by_ppm INTEGER NOT NULL DEFAULT 0 CHECK (cloned_by_ppm IN (0, 1));
ALTER TABLE systems ADD COLUMN clone_state TEXT NOT NULL DEFAULT 'none'
  CHECK (clone_state IN ('none', 'cloning', 'ready', 'error'));
ALTER TABLE systems ADD COLUMN clone_error TEXT;
ALTER TABLE systems ADD COLUMN worca_project_name TEXT;
-- { ready, reasons: [code], checkedAt }; '{}' until the first check.
ALTER TABLE systems ADD COLUMN health_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(health_json));
CREATE UNIQUE INDEX systems_repo_per_space ON systems(space_id, github_repo_id);
