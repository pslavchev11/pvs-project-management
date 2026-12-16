import type { DatabaseSync } from 'node:sqlite';
import type { SettingEntry } from '../../shared/api';

type Json = SettingEntry['value'];

export interface SettingsStore {
  get(key: string): { found: boolean; value: Json };
  set(key: string, value: Json): void;
}

export function createSettingsStore(db: DatabaseSync, now: () => Date = () => new Date()): SettingsStore {
  const select = db.prepare('SELECT value_json FROM settings WHERE key = ?');
  const upsert = db.prepare(
    `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  );
  return {
    get(key) {
      const row = select.get(key) as { value_json: string } | undefined;
      return row ? { found: true, value: JSON.parse(row.value_json) as Json } : { found: false, value: null };
    },
    set(key, value) {
      upsert.run(key, JSON.stringify(value), now().toISOString());
    },
  };
}
