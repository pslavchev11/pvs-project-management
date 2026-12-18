import { describe, expect, it } from 'vitest';
import { hasManualOrder, RankError, rankBetween, rankOnEntry, sortColumn } from '../../src/shared/workflow/rank';
import { STATUSES } from '../../src/shared/workflow/statuses';

describe('rank', () => {
  it('only Backlog and Ready have a manual order', () => {
    expect(STATUSES.filter(hasManualOrder)).toEqual(['backlog', 'ready']);
  });

  it('places at the bottom, or between the neighbours of the drop', () => {
    const first = rankOnEntry(null);
    const second = rankOnEntry(first);
    expect(first < second).toBe(true);
    const middle = rankOnEntry(second, { prev: first, next: second });
    expect(first < middle && middle < second).toBe(true);
    const top = rankOnEntry(second, { prev: null, next: first });
    expect(top < first).toBe(true);
  });

  it('keeps finding room after many inserts at the same spot', () => {
    let lo = rankBetween(null, null);
    const hi = rankBetween(lo, null);
    for (let i = 0; i < 200; i += 1) {
      const mid = rankBetween(lo, hi);
      expect(lo < mid && mid < hi).toBe(true);
      lo = mid;
    }
  });

  it('refuses neighbours that are out of order (a stale board)', () => {
    expect(() => rankBetween('a2', 'a1')).toThrow(RankError);
    expect(() => rankBetween('a1', 'a1')).toThrow(RankError);
  });

  it('sorts Backlog by rank and other columns by updatedAt, newest first', () => {
    const cards = [
      { id: 'x', rank: 'a2', updatedAt: '2026-01-03' },
      { id: 'y', rank: null, updatedAt: '2026-01-09' },
      { id: 'z', rank: 'a1', updatedAt: '2026-01-01' },
    ];
    expect(sortColumn('backlog', cards).map((c) => c.id)).toEqual(['z', 'x', 'y']);
    expect(sortColumn('in_review', cards).map((c) => c.id)).toEqual(['y', 'x', 'z']);
  });
});
