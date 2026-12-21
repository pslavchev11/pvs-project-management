/** Which cards each board column shows, in which order. Pure, so the rules are tested without rendering. */
import type { Ticket } from '../../../shared/api';
import { sortColumn } from '../../../shared/workflow/rank';
import { COLUMN_ORDER, type Status } from '../../../shared/workflow/statuses';
import { type Filters, matchesFilters } from '../../data/filters';

/** Done shows the last 14 days unless "Show older" is on: without it the column slows the board within weeks. */
export const DONE_WINDOW_DAYS = 14;

export interface ColumnView {
  status: Status;
  /** The cards to render, sorted: rank in Backlog/Ready, newest change first elsewhere. */
  cards: Ticket[];
  /** Cards in the column after the filters (what the count pill shows), older Done cards included. */
  count: number;
  /** Cards in the column before the filters. */
  total: number;
  /** Done only: matching cards older than the window, hidden until "Show older". */
  older: number;
}

export interface ColumnOptions {
  filters: Filters;
  showRejected: boolean;
  showOlderDone: boolean;
  now: Date;
  me?: string;
}

export const boardStatuses = (showRejected: boolean): Status[] =>
  COLUMN_ORDER.filter((s) => showRejected || s !== 'rejected');

export function buildColumns(tickets: readonly Ticket[], o: ColumnOptions): ColumnView[] {
  const cutoff = new Date(o.now.getTime() - DONE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  return boardStatuses(o.showRejected).map((status) => {
    const all = tickets.filter((t) => t.status === status);
    const matching = all.filter((t) => matchesFilters(t, o.filters, o.me));
    let shown = matching;
    let older = 0;
    if (status === 'done' && !o.showOlderDone) {
      shown = matching.filter((t) => t.updatedAt >= cutoff);
      older = matching.length - shown.length;
    }
    return { status, cards: sortColumn(status, shown), count: matching.length, total: all.length, older };
  });
}
