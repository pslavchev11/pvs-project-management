import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadMigrations, type MigrateResult, migrate } from './migrate';

/**
 * Electron's bundled Node ships node:sqlite (checked on Electron 45 / Node 24.24 / SQLite 3.54), so PPM uses
 * DatabaseSync like worca does: no native module, no ABI rebuilds, and vitest tests the same driver in plain Node.
 */
const MIGRATION_FILES = import.meta.glob<string>('./migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});
export const MIGRATIONS = loadMigrations(MIGRATION_FILES);

export const DB_FILE_NAME = 'ppm.db';

export interface OpenedDatabase {
  db: DatabaseSync;
  file: string;
  migrations: MigrateResult;
}

/** Open (or create) the database, set the pragmas, and bring the schema up to date. `file` may be ':memory:'. */
export function openDatabase(file: string, migrations = MIGRATIONS): OpenedDatabase {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA busy_timeout = 5000');
    return { db, file, migrations: migrate(db, migrations) };
  } catch (e) {
    db.close();
    throw e;
  }
}
