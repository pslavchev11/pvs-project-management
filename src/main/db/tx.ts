import type { DatabaseSync } from 'node:sqlite';

/**
 * Run `fn` in one write transaction. BEGIN IMMEDIATE takes the write lock up front, so two connections cannot both
 * read and then both write (the busy_timeout pragma makes the second wait). Rolls back if `fn` throws.
 */
export function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  }
}
