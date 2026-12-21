/**
 * The Backlog sub-tab: the Backlog column as a full-width ranked list, the comfortable place to prioritise. Drag a
 * row by its handle (or Space, arrows, Space) to reorder; tick rows and "Mark ready" moves them to Ready in rank
 * order (to the bottom, so their relative order holds).
 */
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Checkbox as C } from 'radix-ui';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { System, Ticket } from '../../../shared/api';
import { sortColumn } from '../../../shared/workflow/rank';
import { openTicket } from '../../app/TopBar';
import { Button, CheckIcon, cx, DragIcon, EmptySlot, useToast } from '../../components/ui';
import { type Filters, matchesFilters } from '../../data/filters';
import { useTicketWrites } from '../../data/writes';
import { errorText, RouteBadge, TypeIcon } from '../../lib/labels';
import { dndAccessibility } from './dnd-a11y';

function Row({
  ticket,
  index,
  systemName,
  selected,
  onSelect,
}: {
  ticket: Ticket;
  index: number;
  systemName: string | null;
  selected: boolean;
  onSelect(selected: boolean): void;
}) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: ticket.id,
  });
  return (
    <li
      ref={setNodeRef}
      data-ticket-id={ticket.id}
      data-ticket-key={ticket.key}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cx(
        'flex min-w-0 items-center gap-3 rounded-lg border border-border bg-bg-control px-3 py-2',
        isDragging && 'relative z-10 shadow-overlay',
        selected && 'border-accent',
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={t('backlog.dragHandle', { key: ticket.key, position: index + 1 })}
        className="inline-flex size-7 shrink-0 cursor-grab items-center justify-center rounded-md text-fg-muted hover:bg-bg-control-hover hover:text-fg"
      >
        <DragIcon size="sm" />
      </button>
      <C.Root
        checked={selected}
        onCheckedChange={(c) => onSelect(c === true)}
        aria-label={t('backlog.select', { key: ticket.key })}
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm border border-border-control bg-bg-control text-on-accent data-[state=checked]:border-accent data-[state=checked]:bg-accent"
      >
        <C.Indicator>
          <CheckIcon size="sm" className="size-3.5" />
        </C.Indicator>
      </C.Root>
      <span className="w-8 shrink-0 text-right text-caption tabular-nums text-fg-muted">{index + 1}</span>
      <span className="w-16 shrink-0 text-caption tabular-nums text-fg-secondary">{ticket.key}</span>
      <TypeIcon type={ticket.type} t={t} />
      <button
        type="button"
        onClick={() => openTicket(ticket.key)}
        className="min-w-0 flex-1 truncate rounded-sm text-left text-body text-fg hover:underline"
      >
        {ticket.title}
      </button>
      {systemName && (
        <span className="hidden max-w-40 truncate rounded-sm bg-bg-pill px-1.5 text-caption text-fg-secondary lg:inline">
          {systemName}
        </span>
      )}
      <RouteBadge route={ticket.route} t={t} />
    </li>
  );
}

export function BacklogList({
  tickets,
  systems,
  filters,
}: {
  tickets: readonly Ticket[] | undefined;
  systems: readonly System[];
  filters: Filters;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const writes = useTicketWrites();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const systemName = useMemo(() => new Map(systems.map((s) => [s.id, s.name])), [systems]);
  const rows = useMemo(
    () =>
      sortColumn(
        'backlog',
        (tickets ?? []).filter((x) => x.status === 'backlog' && matchesFilters(x, filters)),
      ),
    [tickets, filters],
  );
  const chosen = rows.filter((r) => selected.has(r.id));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = rows.map((r) => r.id);
    const order = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    const at = order.indexOf(String(active.id));
    const ticket = rows.find((r) => r.id === active.id);
    if (!ticket) return;
    const r = await writes.reorder({
      ticket,
      expectedVersion: ticket.version,
      prevId: order[at - 1] ?? null,
      nextId: order[at + 1] ?? null,
    });
    if (!r.ok) toast({ tone: 'danger', title: errorText(t, r.error), description: ticket.key });
  };

  const markReady = async () => {
    setBusy(true);
    const failed: string[] = [];
    let moved = 0;
    for (const ticket of chosen) {
      const r = await writes.transition({
        ticket,
        action: 'mark_ready',
        to: 'ready',
        expectedVersion: ticket.version,
        optimistic: true,
      });
      if (r.ok) moved++;
      else failed.push(`${ticket.key}: ${errorText(t, r.error)}`);
    }
    setBusy(false);
    setSelected(new Set());
    if (moved > 0) toast({ tone: 'success', title: t('backlog.markedReady', { count: moved }) });
    if (failed.length > 0) {
      toast({
        tone: 'danger',
        title: t('backlog.notMarked', { count: failed.length }),
        description: failed.join('\n'),
      });
    }
  };

  const allSelected = rows.length > 0 && chosen.length === rows.length;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4" data-testid="backlog-list">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="ghost"
          size="sm"
          disabled={rows.length === 0}
          onClick={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))}
        >
          {t(allSelected ? 'backlog.selectNone' : 'backlog.selectAll')}
        </Button>
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          disabled={chosen.length === 0}
          onClick={() => void markReady()}
        >
          {t('backlog.markReady', { count: chosen.length })}
        </Button>
        <p className="text-caption text-fg-muted">{t('board.backlogHint')}</p>
      </div>
      {tickets !== undefined && rows.length === 0 ? (
        <EmptySlot className="bg-bg-column">{t('board.noTickets')}</EmptySlot>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={(e) => void onDragEnd(e)}
          accessibility={dndAccessibility(
            t,
            (id) => rows.find((r) => r.id === id)?.key ?? String(id),
            (over) => t('backlog.position', { position: rows.findIndex((r) => r.id === over.id) + 1 }),
          )}
        >
          <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
            <ol className="flex flex-col gap-1.5" aria-label={t('board.tabs.backlog')}>
              {rows.map((ticket, i) => (
                <Row
                  key={ticket.id}
                  ticket={ticket}
                  index={i}
                  systemName={ticket.systemId ? (systemName.get(ticket.systemId) ?? null) : null}
                  selected={selected.has(ticket.id)}
                  onSelect={(on) =>
                    setSelected((s) => {
                      const next = new Set(s);
                      if (on) next.add(ticket.id);
                      else next.delete(ticket.id);
                      return next;
                    })
                  }
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}
