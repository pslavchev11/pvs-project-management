import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, openDatabase } from './client';
import { loadMigrations, migrate } from './migrate';
import { createSettingsStore } from './settings';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm db-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('loadMigrations', () => {
  it('sorts by number and parses names', () => {
    const m = loadMigrations({ './migrations/0002_b.sql': 'B', './migrations/0001_a.sql': 'A' });
    expect(m).toEqual([
      { version: 1, name: 'a', sql: 'A' },
      { version: 2, name: 'b', sql: 'B' },
    ]);
  });

  it('refuses bad names and duplicate numbers', () => {
    expect(() => loadMigrations({ './migrations/init.sql': '' })).toThrow(/NNNN_name/);
    expect(() => loadMigrations({ 'a/0001_x.sql': '', 'b/0001_y.sql': '' })).toThrow(/two migrations/);
  });

  it('the bundled migrations start at 0001_init', () => {
    expect(MIGRATIONS[0]).toMatchObject({ version: 1, name: 'init' });
  });
});

describe('migrate', () => {
  const m1 = { version: 1, name: 'a', sql: 'CREATE TABLE a (x INTEGER);' };
  const m2 = { version: 2, name: 'b', sql: 'CREATE TABLE b (y INTEGER); INSERT INTO b VALUES (1);' };

  it('applies each migration once, in order', () => {
    const db = new DatabaseSync(':memory:');
    expect(migrate(db, [m1])).toEqual({ applied: [1], current: 1 });
    expect(migrate(db, [m1, m2])).toEqual({ applied: [2], current: 2 });
    expect(migrate(db, [m1, m2])).toEqual({ applied: [], current: 2 });
    expect(db.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all()).toEqual([
      { version: 1, name: 'a' },
      { version: 2, name: 'b' },
    ]);
  });

  it('rolls a failing file back as a whole and stops', () => {
    const db = new DatabaseSync(':memory:');
    const bad = { version: 2, name: 'bad', sql: 'CREATE TABLE half (z INTEGER); THIS IS NOT SQL;' };
    expect(() => migrate(db, [m1, bad])).toThrow(/migration 2_bad failed/);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all();
    expect(tables.map((t) => (t as { name: string }).name)).toEqual(['a', 'schema_migrations']);
  });

  it('refuses a database written by a newer build', () => {
    const db = new DatabaseSync(':memory:');
    migrate(db, [m1, m2]);
    expect(() => migrate(db, [m1])).toThrow(/newer PPM/);
  });
});

describe('openDatabase', () => {
  it('creates the file with WAL, foreign keys and a busy timeout, and runs the migrations', () => {
    const file = path.join(dir, 'nested folder', 'ppm.db');
    const { db, migrations } = openDatabase(file);
    try {
      expect(fs.existsSync(file)).toBe(true);
      expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
      expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
      expect(db.prepare('PRAGMA busy_timeout').get()).toEqual({ timeout: 5000 });
      expect(migrations.current).toBe(MIGRATIONS.at(-1)?.version);
    } finally {
      db.close();
    }
  });
});

describe('settings store', () => {
  it('round-trips JSON values and survives reopening', () => {
    const file = path.join(dir, 'ppm.db');
    let opened = openDatabase(file);
    let store = createSettingsStore(opened.db);
    expect(store.get('ui.language')).toEqual({ found: false, value: null });
    store.set('ui.language', 'bg');
    store.set('x.obj', { a: [1, 'two', null], b: true });
    store.set('ui.language', 'en');
    opened.db.close();

    opened = openDatabase(file);
    store = createSettingsStore(opened.db);
    expect(store.get('ui.language')).toEqual({ found: true, value: 'en' });
    expect(store.get('x.obj')).toEqual({ found: true, value: { a: [1, 'two', null], b: true } });
    opened.db.close();
  });

  it('the table refuses text that is not JSON', () => {
    const { db } = openDatabase(':memory:');
    expect(() => db.prepare("INSERT INTO settings VALUES ('k', 'not json', 'now')").run()).toThrow();
    db.close();
  });
});
