import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { System, Ticket } from '../../../shared/api';
import { COLUMN_ORDER, ROUTES, TICKET_TYPES } from '../../../shared/workflow/statuses';
import { Button, cx, FilterSelect } from '../../components/ui';
import { ALL, DEFAULT_FILTERS, type Filters, isFiltered, NONE } from '../../data/filters';
import { personName } from '../../lib/labels';

export interface FilterBarProps {
  filters: Filters;
  onChange(change: Partial<Filters>): void;
  tickets: readonly Ticket[];
  systems: readonly System[];
  /** My tickets pins "Mine" on; the toggle is not shown there. */
  hideMine?: boolean;
  /** Status and route too: for the lists, where they are not columns. */
  showStatus?: boolean;
  className?: string;
}

/** All systems / All types / Requester / Owner / Mine, on the board, the backlog and the lists. The lists add Status and Route. */
export function FilterBar({
  filters,
  onChange,
  tickets,
  systems,
  hideMine = false,
  showStatus = false,
  className,
}: FilterBarProps) {
  const { t } = useTranslation();
  const people = useMemo(() => {
    const requesters = new Set<string>();
    const owners = new Set<string>();
    for (const x of tickets) {
      requesters.add(x.requester);
      if (x.owner) owners.add(x.owner);
    }
    // A filter from the URL stays selectable even when no ticket matches it any more.
    if (filters.requester !== ALL) requesters.add(filters.requester);
    if (filters.owner !== ALL && filters.owner !== NONE) owners.add(filters.owner);
    const sorted = (s: Set<string>) => [...s].sort((a, b) => personName(t, a).localeCompare(personName(t, b)));
    return { requesters: sorted(requesters), owners: sorted(owners) };
  }, [tickets, filters.requester, filters.owner, t]);

  const systemOptions = [
    { value: ALL, label: t('filters.allSystems') },
    ...systems.map((s) => ({ value: s.id, label: s.name })),
    { value: NONE, label: t('filters.noSystem') },
  ];
  if (filters.system !== ALL && !systemOptions.some((o) => o.value === filters.system)) {
    systemOptions.push({ value: filters.system, label: filters.system });
  }
  const reset = { ...DEFAULT_FILTERS, ...(hideMine ? { mine: filters.mine } : {}) };

  return (
    <fieldset className={cx('m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0', className)}>
      <legend className="sr-only">{t('filters.label')}</legend>
      {showStatus && (
        <>
          <FilterSelect
            label={t('filters.status')}
            value={filters.status}
            onValueChange={(status) => onChange({ status: status as Filters['status'] })}
            options={[
              { value: ALL, label: t('filters.allStatuses') },
              ...COLUMN_ORDER.map((v) => ({ value: v, label: t(`status.${v}`) })),
            ]}
          />
          <FilterSelect
            label={t('filters.route')}
            value={filters.route}
            onValueChange={(route) => onChange({ route: route as Filters['route'] })}
            options={[
              { value: ALL, label: t('filters.anyRoute') },
              ...ROUTES.map((v) => ({ value: v, label: t(`ticket.routes.${v}`) })),
            ]}
          />
        </>
      )}
      <FilterSelect
        label={t('filters.system')}
        value={filters.system}
        onValueChange={(system) => onChange({ system })}
        options={systemOptions}
      />
      <FilterSelect
        label={t('filters.type')}
        value={filters.type}
        onValueChange={(type) => onChange({ type: type as Filters['type'] })}
        options={[
          { value: ALL, label: t('filters.allTypes') },
          ...TICKET_TYPES.map((v) => ({ value: v, label: t(`ticket.types.${v}`) })),
        ]}
      />
      <FilterSelect
        label={t('filters.requester')}
        value={filters.requester}
        onValueChange={(requester) => onChange({ requester })}
        options={[
          { value: ALL, label: t('filters.anyone') },
          ...people.requesters.map((p) => ({ value: p, label: personName(t, p) })),
        ]}
      />
      <FilterSelect
        label={t('filters.owner')}
        value={filters.owner}
        onValueChange={(owner) => onChange({ owner })}
        options={[
          { value: ALL, label: t('filters.anyone') },
          ...people.owners.map((p) => ({ value: p, label: personName(t, p) })),
          { value: NONE, label: t('filters.noOwner') },
        ]}
      />
      {!hideMine && (
        <Button
          aria-pressed={filters.mine}
          onClick={() => onChange({ mine: !filters.mine })}
          className={filters.mine ? 'border-accent bg-bg-nav-active text-fg-nav-active' : undefined}
        >
          {t('filters.mine')}
        </Button>
      )}
      {isFiltered({ ...filters, mine: hideMine ? false : filters.mine }) && (
        <Button variant="ghost" onClick={() => onChange(reset)}>
          {t('filters.clear')}
        </Button>
      )}
    </fieldset>
  );
}
