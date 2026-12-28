/**
 * The board with drag and drop (dnd-kit; pointer and keyboard sensors) and, for every card, the Move to menu.
 *
 * - On drag start the card's drop targets come from the engine (`tickets.get`); every other column is dimmed and
 *   says why while the pointer is over it. Dimmed columns still scroll and show their cards: only the drop is off.
 * - The drop sends the version from drag start, so a card that changed meanwhile is refused (CONFLICT), not moved
 *   on stale state.
 * - Same column: reorder in Backlog and Ready, nothing elsewhere.
 */
import {
  type CollisionDetection,
  closestCorners,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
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
import { useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentRun, DropPosition, System, Ticket, TicketDetails } from '../../../shared/api';
import { hasManualOrder } from '../../../shared/workflow/rank';
import type { Status } from '../../../shared/workflow/statuses';
import { useApi } from '../../app/preferences';
import { openTicket } from '../../app/TopBar';
import { Button, useToast } from '../../components/ui';
import { useAgentStatus } from '../../data/agents';
import type { Filters } from '../../data/filters';
import { fetchDetails } from '../../data/queries';
import { useSpace } from '../../data/space';
import { type Pending, usePendingMap, useTicketWrites } from '../../data/writes';
import { errorText, noStepText, refusalText } from '../../lib/labels';
import { Column } from './Column';
import { buildColumns, type ColumnView } from './columns';
import { dndAccessibility } from './dnd-a11y';
import { MoveToMenu } from './MoveToMenu';
import { claimFocus, focusTicket, type MoveSpec, useMoves } from './moves';
import { TicketCard } from './TicketCard';

export interface BoardProps {
  /** Undefined while loading. */
  tickets: readonly Ticket[] | undefined;
  systems: readonly System[];
  filters: Filters;
  showRejected: boolean;
}

const COLUMN_PREFIX = 'col:';
const columnId = (status: Status) => `${COLUMN_PREFIX}${status}`;

interface DragState {
  ticket: Ticket;
  /** The version at drag start: what the drop sends as expectedVersion. */
  version: number;
  /** Null until tickets.get answers. */
  details: TicketDetails | null;
}

/** Prefer a card under the pointer (a position inside the column) over the column itself. */
const collisions: CollisionDetection = (args) => {
  if (args.pointerCoordinates) {
    const hits = pointerWithin(args);
    const cards = hits.filter((h) => !String(h.id).startsWith(COLUMN_PREFIX));
    return cards.length > 0 ? cards : hits;
  }
  return closestCorners(args);
};

/** The status a droppable belongs to: a column, or the column of the card under the pointer. */
const statusOf = (over: DragEndEvent['over']): Status | null => {
  if (!over) return null;
  const id = String(over.id);
  if (id.startsWith(COLUMN_PREFIX)) return id.slice(COLUMN_PREFIX.length) as Status;
  return (over.data.current?.status as Status | undefined) ?? null;
};

/** Where the card lands in a manually ordered column: between its new neighbours (null at either end). */
export function dropPosition(col: ColumnView | undefined, activeId: string, overId: string): DropPosition {
  const ids = (col?.cards ?? []).map((c) => c.id);
  const from = ids.indexOf(activeId);
  const overIndex = ids.indexOf(overId);
  let order: string[];
  if (from !== -1) {
    // Reorder inside the column: the card takes the place of the one it is over (or goes last on the column).
    order = arrayMove(ids, from, overIndex === -1 ? ids.length - 1 : overIndex);
  } else {
    // Entering the column: above the card it is over, or at the bottom.
    order = [...ids];
    order.splice(overIndex === -1 ? ids.length : overIndex, 0, activeId);
  }
  const at = order.indexOf(activeId);
  return { prevId: order[at - 1] ?? null, nextId: order[at + 1] ?? null };
}

/** True when a card dropped in its own column lands between the neighbours it already has (nothing to write). */
export function isSamePlace(col: ColumnView | undefined, activeId: string, position: DropPosition): boolean {
  const ids = (col?.cards ?? []).map((c) => c.id);
  const at = ids.indexOf(activeId);
  if (at === -1) return false;
  return (ids[at - 1] ?? null) === position.prevId && (ids[at + 1] ?? null) === position.nextId;
}

function DroppableColumn({
  col,
  drag,
  hovered,
  onHover,
  children,
  footer,
}: {
  col: ColumnView;
  drag: DragState | null;
  hovered: boolean;
  onHover(status: Status | null): void;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  const { t } = useTranslation();
  const from = drag?.ticket.status;
  const details = drag?.details ?? null;
  const own = from === col.status;
  const target = details?.drops.targets.find((d) => d.status === col.status);
  // Until the targets arrive nothing is dimmed (the request is local and quick), but nothing can be dropped either.
  const allowed = drag !== null && (own || target !== undefined);
  const dimmed = drag !== null && details !== null && !allowed;
  const refused = details?.drops.refused.find((d) => d.status === col.status);
  const reason =
    dimmed && from ? (refused ? refusalText(t, refused.refusal) : noStepText(t, from, col.status)) : undefined;
  const { setNodeRef, isOver } = useDroppable({
    id: columnId(col.status),
    data: { status: col.status },
    disabled: drag !== null && !allowed,
  });
  return (
    <Column
      ref={setNodeRef}
      status={col.status}
      count={col.count}
      total={col.total}
      empty={col.cards.length === 0}
      dimmed={dimmed}
      dimReason={reason}
      dropTarget={drag !== null && target !== undefined}
      over={isOver}
      showReason={hovered}
      onPointerEnter={drag ? () => onHover(col.status) : undefined}
      onPointerLeave={drag ? () => onHover(null) : undefined}
      footer={footer}
    >
      {children}
    </Column>
  );
}

function DraggableCard({
  ticket,
  systemName,
  pending,
  run,
  sortable,
  droppable,
  statuses,
  onPick,
}: {
  ticket: Ticket;
  systemName: string | null;
  pending: Pending | undefined;
  run: AgentRun | undefined;
  /** In Backlog/Ready: the card is also a sortable drop position. */
  sortable: boolean;
  /** False while its column cannot take the dragged card. */
  droppable: boolean;
  statuses: readonly Status[];
  onPick(spec: Omit<MoveSpec, 'via'>): void;
}) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: ticket.id,
    data: { status: ticket.status },
    disabled: { draggable: pending !== undefined, droppable: !sortable || !droppable },
  });
  // A card that moved column mounts anew: take focus back if a move promised it.
  useEffect(() => claimFocus(ticket.id), [ticket.id]);
  // The menu renders in a portal, but React still bubbles its events through the card: ignore those.
  const fromCard = (e: { target: EventTarget; currentTarget: HTMLElement }) =>
    e.currentTarget.contains(e.target as Node);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' && !isDragging) {
      e.preventDefault();
      openTicket(ticket.key);
      return;
    }
    if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      setMenuOpen(true);
      return;
    }
    listeners?.onKeyDown?.(e);
  };
  return (
    <TicketCard
      ref={setNodeRef}
      ticket={ticket}
      systemName={systemName}
      pending={pending}
      run={run}
      ghost={isDragging}
      style={sortable ? { transform: CSS.Translate.toString(transform), transition } : undefined}
      {...attributes}
      {...listeners}
      onPointerDown={(e) => {
        if (fromCard(e)) listeners?.onPointerDown?.(e);
      }}
      aria-label={`${ticket.key} ${ticket.title}, ${t(`ticket.routes.${ticket.route}`)}`}
      onKeyDown={onKeyDown}
      onClick={(e) => {
        if (fromCard(e)) openTicket(ticket.key);
      }}
      actions={
        <MoveToMenu ticket={ticket} statuses={statuses} open={menuOpen} onOpenChange={setMenuOpen} onPick={onPick} />
      }
    />
  );
}

export function Board({ tickets, systems, filters, showRejected }: BoardProps) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const writes = useTicketWrites();
  const { run, dialogs } = useMoves();
  const pending = usePendingMap();
  const { space } = useSpace();
  const runs = useAgentStatus(space?.id ?? null);
  const [showOlderDone, setShowOlderDone] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hovered, setHovered] = useState<Status | null>(null);
  const detailsPromise = useRef<Promise<TicketDetails | null> | null>(null);

  const systemName = useMemo(() => new Map(systems.map((s) => [s.id, s.name])), [systems]);
  const columns = useMemo(
    () => buildColumns(tickets ?? [], { filters, showRejected, showOlderDone, now: new Date() }),
    [tickets, filters, showRejected, showOlderDone],
  );
  const statuses = useMemo(() => columns.map((c) => c.status), [columns]);

  const sensors = useSensors(
    // A small distance, so a click opens the drawer instead of becoming a tiny drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Enter opens the card and M its menu; Space picks it up and drops it.
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  );

  const onDragStart = useCallback(
    ({ active }: DragStartEvent) => {
      const ticket = tickets?.find((x) => x.id === active.id);
      if (!ticket) return;
      setDrag({ ticket, version: ticket.version, details: null });
      const promise = fetchDetails(api, qc, ticket.id).then(
        (details) => {
          setDrag((d) => (d && d.ticket.id === ticket.id ? { ...d, details } : d));
          return details;
        },
        () => null,
      );
      detailsPromise.current = promise;
    },
    [api, qc, tickets],
  );

  const onDragEnd = useCallback(
    async ({ active, over }: DragEndEvent) => {
      const state = drag;
      setDrag(null);
      setHovered(null);
      if (!state || !over) return;
      const to = statusOf(over);
      if (!to) return;
      const col = columns.find((c) => c.status === to);
      const overId = String(over.id);
      const { ticket, version } = state;

      if (to === ticket.status) {
        if (!hasManualOrder(to)) return;
        const position = dropPosition(col, ticket.id, overId);
        if (isSamePlace(col, ticket.id, position)) {
          focusTicket(ticket.id);
          return;
        }
        const r = await writes.reorder({ ticket, expectedVersion: version, ...position });
        if (!r.ok) toast({ tone: 'danger', title: errorText(t, r.error), description: ticket.key });
        focusTicket(ticket.id);
        return;
      }

      const details = state.details ?? (await detailsPromise.current);
      const target = details?.drops.targets.find((d) => d.status === to);
      if (!details || !target) return;
      await run({
        ticket,
        action: target.action,
        to,
        requires: target.requires,
        mode: target.mode,
        optimistic: target.optimistic,
        expectedVersion: version,
        position: hasManualOrder(to) ? dropPosition(col, ticket.id, overId) : null,
        pr: details.pr,
        via: 'drag',
      });
    },
    [drag, columns, writes, run, toast, t],
  );

  const name = (id: string | number) => tickets?.find((x) => x.id === id)?.key ?? String(id);
  const accessibility = dndAccessibility(t, name, (over) => {
    const status = statusOf(over);
    return status ? t(`status.${status}`) : '';
  });

  const pick = (spec: Omit<MoveSpec, 'via'>) => void run({ ...spec, via: 'menu' });

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisions}
      onDragStart={onDragStart}
      onDragEnd={(e) => void onDragEnd(e)}
      onDragCancel={() => {
        setDrag(null);
        setHovered(null);
      }}
      autoScroll={{ threshold: { x: 0.12, y: 0.15 }, acceleration: 12 }}
      accessibility={accessibility}
    >
      <div
        data-testid="board"
        data-dragging={drag ? 'true' : undefined}
        aria-busy={tickets === undefined || undefined}
        className="flex min-h-0 flex-1 items-stretch gap-2 overflow-x-auto px-4 pb-4"
      >
        {columns.map((col) => {
          const from = drag?.ticket.status;
          const target = drag?.details?.drops.targets.some((d) => d.status === col.status) ?? false;
          const droppable = drag === null || from === col.status || target;
          return (
            <DroppableColumn
              key={col.status}
              col={col}
              drag={drag}
              hovered={hovered === col.status}
              onHover={setHovered}
              footer={
                col.older > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setShowOlderDone(true)}>
                    {t('board.showOlder', { count: col.older })}
                  </Button>
                )
              }
            >
              <SortableContext items={col.cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
                {col.cards.map((ticket) => (
                  <DraggableCard
                    key={ticket.id}
                    ticket={ticket}
                    systemName={ticket.systemId ? (systemName.get(ticket.systemId) ?? null) : null}
                    pending={pending.get(ticket.id)}
                    run={runs.get(ticket.id)}
                    sortable={hasManualOrder(col.status)}
                    droppable={droppable}
                    statuses={statuses}
                    onPick={pick}
                  />
                ))}
              </SortableContext>
            </DroppableColumn>
          );
        })}
      </div>
      {/* The moving copy follows the pointer without catching it, so the columns under it still get hover. */}
      <DragOverlay dropAnimation={null} style={{ pointerEvents: 'none' }}>
        {drag && (
          <TicketCard
            ticket={drag.ticket}
            systemName={drag.ticket.systemId ? (systemName.get(drag.ticket.systemId) ?? null) : null}
            run={runs.get(drag.ticket.id)}
            overlay
          />
        )}
      </DragOverlay>
      {dialogs}
    </DndContext>
  );
}
