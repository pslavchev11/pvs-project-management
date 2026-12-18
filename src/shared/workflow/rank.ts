/**
 * Manual card order. Only Backlog and Ready have one: a card entering them gets a fractional-index rank (at the
 * bottom, or at the drop position), a card leaving loses it, and every other column sorts by `updatedAt`, newest first.
 * Ranks compare as plain strings (code unit order), which is also SQLite's BINARY collation.
 */
import { generateKeyBetween } from 'fractional-indexing';
import type { Status } from './statuses';

export const MANUAL_ORDER_STATUSES: readonly Status[] = ['backlog', 'ready'];
export const hasManualOrder = (status: Status): boolean => MANUAL_ORDER_STATUSES.includes(status);

/** Where a dropped card lands: the ranks of the cards just above and just below it (null at either end). */
export interface RankPosition {
  prev: string | null;
  next: string | null;
}

export class RankError extends Error {
  override readonly name = 'RankError';
}

/** A rank strictly between `prev` and `next`. Throws RankError when they are out of order (a stale board). */
export function rankBetween(prev: string | null, next: string | null): string {
  if (prev !== null && next !== null && prev >= next) {
    throw new RankError(`cannot place between ${prev} and ${next}: they are not in order`);
  }
  try {
    return generateKeyBetween(prev, next);
  } catch (e) {
    throw new RankError(e instanceof Error ? e.message : String(e));
  }
}

/** The rank for a card entering a manually ordered column: at `position` if given, else below `lastRank`. */
export const rankOnEntry = (lastRank: string | null, position?: RankPosition | null): string =>
  position ? rankBetween(position.prev, position.next) : rankBetween(lastRank, null);

const byRank = (a: string | null, b: string | null): number => {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
};

/** Sort one column's cards: by rank in Backlog/Ready (unranked last), otherwise by `updatedAt`, newest first. */
export function sortColumn<T extends { rank: string | null; updatedAt: string }>(
  status: Status,
  cards: readonly T[],
): T[] {
  const sorted = [...cards];
  if (hasManualOrder(status)) sorted.sort((a, b) => byRank(a.rank, b.rank) || (a.updatedAt < b.updatedAt ? 1 : -1));
  else sorted.sort((a, b) => (a.updatedAt === b.updatedAt ? 0 : a.updatedAt < b.updatedAt ? 1 : -1));
  return sorted;
}
