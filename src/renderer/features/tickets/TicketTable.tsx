/**
 * My tickets and All tickets: every ticket of the space as a sortable table, with the board's filters. "Mine" means
 * I am the requester or the owner. The sort is kept in the URL (`sort=updated&dir=desc`) like the filters.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Ticket } from '../../../shared/api';
import { COLUMN_ORDER } from '../../../shared/workflow/statuses';
import { updateHashQuery, useHashQuery } from '../../app/router';
import { openTicket } from '../../app/TopBar';
import { ArrowUpIcon, cx, EmptySlot, StatusDot } from '../../components/ui';
import { matchesFilters, useFilters } from '../../data/filters';
import { useSystems, useTickets } from '../../data/queries';
import { useSpace } from '../../data/space';
import { personName, RouteBadge, TypeIcon } from '../../lib/labels';
import { fullTime, relativeTime } from '../../lib/time';
import { FilterBar } from '../board/FilterBar';

const SORT_KEYS = ['key', 'title', 'status', 'type', 'system', 'route', 'owner', 'updated'] as const;
type SortKey = (typeof SORT_KEYS)[number];
type Dir = 'asc' | 'desc';
const isSortKey = (v: string | null): v is SortKey => v !== null && (SORT_KEYS as readonly string[]).includes(v);

/** New sorts start descending for dates (newest first), ascending for everything else. */
const firstDir = (key: SortKey): Dir => (key === 'updated' ? 'desc' : 'asc');

export function sortTickets(
  tickets: readonly Ticket[],
  key: SortKey,
  dir: Dir,
  label: { system(id: string | null): string; owner(id: string | null): string },
): Ticket[] {
  const value = (x: Ticket): string | number => {
    switch (key) {
      case 'key':
        return x.number;
      case 'title':
        return x.title.toLocaleLowerCase();
      case 'status':
        return COLUMN_ORDER.indexOf(x.status);
      case 'type':
        return x.type;
      case 'system':
        return label.system(x.systemId).toLocaleLowerCase();
      case 'route':
        return x.route;
      case 'owner':
        return label.owner(x.owner).toLocaleLowerCase();
      case 'updated':
        return x.updatedAt;
    }
  };
  const sign = dir === 'asc' ? 1 : -1;
  return [...tickets].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va < vb) return -sign;
    if (va > vb) return sign;
    return b.number - a.number;
  });
}

export function TicketTable({ mine }: { mine: boolean }) {
  const { t, i18n } = useTranslation();
  const { space, error } = useSpace();
  const tickets = useTickets(space?.id ?? null);
  const systems = useSystems(space?.id ?? null);
  const [filters, setFilters] = useFilters(mine ? { mine: true } : {});
  const query = new URLSearchParams(useHashQuery());
  const sortParam = query.get('sort');
  const sort: SortKey = isSortKey(sortParam) ? sortParam : 'updated';
  const dir: Dir = query.get('dir') === 'asc' ? 'asc' : query.get('dir') === 'desc' ? 'desc' : firstDir(sort);

  const systemName = useMemo(() => new Map((systems.data ?? []).map((s) => [s.id, s.name])), [systems.data]);
  const label = useMemo(
    () => ({
      system: (id: string | null) => (id ? (systemName.get(id) ?? '') : ''),
      owner: (id: string | null) => (id ? personName(t, id) : ''),
    }),
    [systemName, t],
  );
  const rows = useMemo(
    () =>
      sortTickets(
        (tickets.data ?? []).filter((x) => matchesFilters(x, filters)),
        sort,
        dir,
        label,
      ),
    [tickets.data, filters, sort, dir, label],
  );

  const setSort = (key: SortKey) =>
    updateHashQuery((q) => {
      const next: Dir = key === sort ? (dir === 'asc' ? 'desc' : 'asc') : firstDir(key);
      q.set('sort', key);
      q.set('dir', next);
    });

  const header = (key: SortKey, text: string, className?: string) => {
    const active = key === sort;
    return (
      <th
        scope="col"
        aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
        className={cx('py-2 pr-3 text-left text-caption font-semibold text-fg-muted', className)}
      >
        <button
          type="button"
          onClick={() => setSort(key)}
          className={cx(
            'inline-flex items-center gap-1 rounded-sm hover:text-fg',
            active ? 'text-fg-secondary' : undefined,
          )}
        >
          {text}
          <ArrowUpIcon
            size="sm"
            className={cx('size-3.5', !active && 'invisible', active && dir === 'desc' && 'rotate-180')}
          />
        </button>
      </th>
    );
  };

  const title = t(mine ? 'nav.myTickets' : 'nav.allTickets');
  return (
    <section className="flex h-full min-h-0 flex-col" aria-labelledby="tickets-title">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3 pb-3">
        <h1 id="tickets-title" className="text-title text-fg">
          {title}
        </h1>
        <FilterBar
          filters={filters}
          onChange={setFilters}
          tickets={tickets.data ?? []}
          systems={systems.data ?? []}
          hideMine={mine}
          showStatus
        />
        <p className="ml-auto text-caption text-fg-muted tabular-nums" aria-live="polite">
          {t('tickets.count', { count: rows.length })}
        </p>
      </div>
      {error || tickets.error ? (
        <p role="alert" className="px-4 text-body text-danger">
          {t('board.loadFailed', { message: error ?? tickets.error?.message })}
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
          {tickets.data && rows.length === 0 ? (
            <EmptySlot className="bg-bg-column">{t(mine ? 'tickets.noneMine' : 'tickets.none')}</EmptySlot>
          ) : (
            <table className="w-full table-fixed border-collapse" data-testid="ticket-table">
              <caption className="sr-only">{title}</caption>
              <thead className="sticky top-0 bg-bg-page">
                <tr className="border-b border-border">
                  {header('key', t('tickets.columns.key'), 'w-20')}
                  {header('title', t('tickets.columns.title'))}
                  {header('status', t('tickets.columns.status'), 'w-40')}
                  {header('type', t('tickets.columns.type'), 'w-16')}
                  {header('system', t('tickets.columns.system'), 'w-36 max-xl:hidden')}
                  {header('route', t('tickets.columns.route'), 'w-28')}
                  {header('owner', t('tickets.columns.owner'), 'w-28 max-lg:hidden')}
                  {header('updated', t('tickets.columns.updated'), 'w-28')}
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr
                    key={x.id}
                    data-ticket-key={x.key}
                    className="border-b border-border transition-colors duration-150 ease-standard hover:bg-bg-control-hover"
                  >
                    <td className="py-2 pr-3 text-caption text-fg-secondary">{x.key}</td>
                    <td className="min-w-0 py-2 pr-3">
                      <button
                        type="button"
                        onClick={() => openTicket(x.key)}
                        className="block max-w-full truncate rounded-sm text-left text-body text-fg hover:underline"
                      >
                        {x.title}
                      </button>
                    </td>
                    <td className="py-2 pr-3">
                      <StatusDot status={x.status} className="max-w-full" />
                    </td>
                    <td className="py-2 pr-3">
                      <TypeIcon type={x.type} t={t} />
                    </td>
                    <td className="truncate py-2 pr-3 text-caption text-fg-secondary max-xl:hidden">
                      {label.system(x.systemId)}
                    </td>
                    <td className="py-2 pr-3">
                      <RouteBadge route={x.route} t={t} />
                    </td>
                    <td className="truncate py-2 pr-3 text-caption text-fg-secondary max-lg:hidden">
                      {label.owner(x.owner)}
                    </td>
                    <td className="py-2 pr-3 text-caption text-fg-muted">
                      <time dateTime={x.updatedAt} title={fullTime(x.updatedAt, i18n.language)}>
                        {relativeTime(x.updatedAt, i18n.language)}
                      </time>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
