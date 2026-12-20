import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { System, Ticket } from '../../../shared/api';
import { openTicket } from '../../app/TopBar';
import { Button } from '../../components/ui';
import type { Filters } from '../../data/filters';
import { usePendingMap } from '../../data/writes';
import { Column } from './Column';
import { buildColumns } from './columns';
import { TicketCard } from './TicketCard';

export interface BoardProps {
  /** Undefined while loading. */
  tickets: readonly Ticket[] | undefined;
  systems: readonly System[];
  filters: Filters;
  showRejected: boolean;
}

export function Board({ tickets, systems, filters, showRejected }: BoardProps) {
  const { t } = useTranslation();
  const [showOlderDone, setShowOlderDone] = useState(false);
  const pending = usePendingMap();
  const systemName = useMemo(() => new Map(systems.map((s) => [s.id, s.name])), [systems]);
  const columns = useMemo(
    () => buildColumns(tickets ?? [], { filters, showRejected, showOlderDone, now: new Date() }),
    [tickets, filters, showRejected, showOlderDone],
  );

  return (
    <div
      data-testid="board"
      aria-busy={tickets === undefined || undefined}
      className="flex min-h-0 flex-1 items-start gap-2 overflow-x-auto px-4 pb-4"
    >
      {columns.map((col) => (
        <Column
          key={col.status}
          status={col.status}
          count={col.count}
          total={col.total}
          empty={col.cards.length === 0}
          footer={
            col.older > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setShowOlderDone(true)}>
                {t('board.showOlder', { count: col.older })}
              </Button>
            )
          }
        >
          {col.cards.map((ticket) => (
            <TicketCard
              key={ticket.id}
              ticket={ticket}
              systemName={ticket.systemId ? (systemName.get(ticket.systemId) ?? null) : null}
              pending={pending.get(ticket.id)}
              role="button"
              tabIndex={0}
              aria-label={`${ticket.key} ${ticket.title}`}
              onClick={() => openTicket(ticket.key)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') openTicket(ticket.key);
              }}
            />
          ))}
        </Column>
      ))}
    </div>
  );
}
