import type { DatabaseSync } from 'node:sqlite';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Turn `{ './migrations/0001_init.sql': sql }` (what `import.meta.glob` gives) into migrations sorted by version.
 * File names must be `NNNN_name.sql`; versions must be unique.
 */
export function loadMigrations(files: Record<string, string>): Migration[] {
  const migrations = Object.entries(files).map(([file, sql]) => {
    const m = /(?:^|[/])(\d{4})_([a-z0-9_]+)\.sql$/.exec(file);
    if (!m) throw new Error(`migration file name must be NNNN_name.sql: ${file}`);
    return { version: Number(m[1]), name: m[2] as string, sql };
  });
  migrations.sort((a, b) => a.version - b.version);
  for (let i = 1; i < migrations.length; i += 1) {
    if (migrations[i]?.version === migrations[i - 1]?.version) {
      throw new Error(`two migrations with version ${migrations[i]?.version}`);
    }
  }
  return migrations;
}

export interface MigrateResult {
  applied: number[];
  current: number;
}

/**
 * Apply every migration newer than the database, in order, one transaction per file. Forward only: a database that
 * has a version this build does not know (written by a newer PPM) is refused rather than guessed at.
 */
export function migrate(db: DatabaseSync, migrations: readonly Migration[]): MigrateResult {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY NOT NULL,
    name       TEXT NOT NULL,
    applied_at TEXT NOT NULL
  ) STRICT`);

  const done = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version),
  );
  const known = new Set(migrations.map((m) => m.version));
  const unknown = [...done].filter((v) => !known.has(v));
  if (unknown.length > 0) {
    throw new Error(
      `database has migrations this build does not know (${unknown.join(', ')}); it was written by a newer PPM`,
    );
  }

  const insert = db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)');
  const applied: number[] = [];
  for (const m of migrations) {
    if (done.has(m.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(m.sql);
      insert.run(m.version, m.name, new Date().toISOString());
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw new Error(`migration ${m.version}_${m.name} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    applied.push(m.version);
  }
  return { applied, current: Math.max(0, ...done, ...applied) };
}
