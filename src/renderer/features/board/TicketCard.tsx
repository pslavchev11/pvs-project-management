import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { Ticket } from '../../../shared/api';
import { Avatar, cx, Spinner } from '../../components/ui';
import type { Pending } from '../../data/writes';
import { personName, RouteBadge, TypeIcon } from '../../lib/labels';

export interface TicketCardProps extends HTMLAttributes<HTMLDivElement> {
  ticket: Ticket;
  /** System name for the chip, or null when the ticket has none. */
  systemName: string | null;
  pending?: Pending | undefined;
  /** Faded while dragged (the overlay shows the moving copy). */
  ghost?: boolean;
  /** The floating copy under the pointer. */
  overlay?: boolean;
  /** Controls at the end of the first row (the Move to menu). */
  actions?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}

/**
 * One card: key, title (two lines), type, system, route, owner, and a slot where the agent's progress goes (plan 7).
 * The card itself is the focus and drag target; Enter opens the drawer, M the Move to menu (see Board).
 */
export function TicketCard({
  ticket,
  systemName,
  pending,
  ghost = false,
  overlay = false,
  actions,
  className,
  ref,
  ...rest
}: TicketCardProps) {
  const { t } = useTranslation();
  return (
    <div
      ref={ref}
      data-ticket-id={ticket.id}
      data-ticket-key={ticket.key}
      data-status={ticket.status}
      aria-busy={pending ? true : undefined}
      className={cx(
        'group relative flex flex-col gap-2 rounded-lg border border-border bg-bg-control p-3 text-left',
        'transition-[background-color,opacity] duration-150 ease-standard hover:bg-bg-control-hover',
        ghost && 'opacity-40',
        overlay && 'cursor-grabbing shadow-overlay',
        !overlay && 'cursor-pointer',
        className,
      )}
      {...rest}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-caption tabular-nums text-fg-muted">{ticket.key}</span>
        <TypeIcon type={ticket.type} t={t} />
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {actions}
          {ticket.owner && <Avatar name={personName(t, ticket.owner)} />}
        </span>
      </div>
      <p className="line-clamp-2 text-body text-pretty text-fg [overflow-wrap:anywhere]">{ticket.title}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <RouteBadge route={ticket.route} t={t} />
        {systemName && (
          <span className="inline-flex h-5 max-w-36 items-center rounded-sm bg-bg-pill px-1.5 text-caption text-fg-secondary">
            <span className="truncate">{systemName}</span>
          </span>
        )}
        {/* The agent slot: run progress and cost arrive with plan 7. Pending requests show here meanwhile. */}
        <span data-slot="agent" className="ml-auto inline-flex items-center gap-1 text-caption text-fg-secondary">
          {pending && (
            <>
              <Spinner />
              {t(pending === 'starting' ? 'board.pending.starting' : 'board.pending.merging')}
            </>
          )}
        </span>
      </div>
    </div>
  );
}
