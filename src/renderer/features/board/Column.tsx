import { type ReactNode, type Ref, useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { Status } from '../../../shared/workflow/statuses';
import { cx, EmptySlot, StatusDot, Tooltip } from '../../components/ui';

export interface ColumnProps {
  status: Status;
  /** After the filters. */
  count: number;
  /** Before the filters; the count's tooltip says it when a filter hides cards. */
  total: number;
  children: ReactNode;
  empty: boolean;
  /** While dragging: the column cannot take the card. Its cards still show and scroll; only the drop is off. */
  dimmed?: boolean;
  /** Why it is dimmed, shown while the pointer is over the column. */
  dimReason?: string | undefined;
  /** While dragging: the column can take the card. */
  dropTarget?: boolean;
  /** The pointer (or the keyboard drag) is over it now. */
  over?: boolean;
  /** Shows the reason tooltip (the pointer is over the dimmed column). */
  showReason?: boolean;
  footer?: ReactNode;
  onPointerEnter?: (() => void) | undefined;
  onPointerLeave?: (() => void) | undefined;
  ref?: Ref<HTMLElement>;
}

/** Order in Ready is the agent's queue order (plan 7 starts the top agent card first): say so on the header. */
const HEADER_HINT: Partial<Record<Status, string>> = { ready: 'board.readyHint', backlog: 'board.backlogHint' };

export function Column({
  status,
  count,
  total,
  children,
  empty,
  dimmed = false,
  dimReason,
  dropTarget = false,
  over = false,
  showReason = false,
  footer,
  onPointerEnter,
  onPointerLeave,
  ref,
}: ColumnProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const reasonId = useId();
  const hidden = total - count;
  const countText = hidden > 0 ? t('board.countFiltered', { count, total }) : t('board.count', { count });
  const pillClass =
    'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-bg-pill px-1.5 text-caption tabular-nums text-fg-secondary';
  const pillContent = (
    <>
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{countText}</span>
    </>
  );
  // When filters hide cards, the pill is a button so keyboard users reach the tooltip with the total.
  const countPill =
    hidden > 0 ? (
      <Tooltip content={countText}>
        <button type="button" data-testid="column-count" className={pillClass}>
          {pillContent}
        </button>
      </Tooltip>
    ) : (
      <span data-testid="column-count" className={pillClass}>
        {pillContent}
      </span>
    );
  const hint = HEADER_HINT[status];
  const label = (
    // The label ellipsizes; the count never does (long BG labels in a 288 px header).
    <h2 id={headingId} className="flex min-w-0 text-label">
      <StatusDot status={status} />
    </h2>
  );
  return (
    <section
      ref={ref}
      aria-labelledby={headingId}
      aria-describedby={dimmed && dimReason ? reasonId : undefined}
      data-column={status}
      data-dimmed={dimmed || undefined}
      data-drop-target={dropTarget || undefined}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className={cx(
        'relative flex min-h-0 w-72 shrink-0 flex-col rounded-lg bg-bg-column outline-offset-[-1px]',
        'transition-[outline-color] duration-150 ease-standard',
        dropTarget && over && 'outline-1 outline-accent outline-dashed',
      )}
    >
      <header className="flex min-w-0 items-center justify-between gap-2 px-3 pt-2.5 pb-2">
        {hint ? (
          <Tooltip content={t(hint)}>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users reach the header hint */}
            <div tabIndex={0} className="flex min-w-0 rounded-sm">
              {label}
            </div>
          </Tooltip>
        ) : (
          label
        )}
        {countPill}
      </header>
      {dimmed && dimReason && (
        <p
          id={reasonId}
          role="tooltip"
          className={cx(
            'absolute top-10 right-2 left-2 z-10 rounded-md border border-border bg-bg-raised px-2 py-1 text-caption text-fg shadow-overlay',
            !showReason && 'sr-only',
          )}
        >
          {dimReason}
        </p>
      )}
      <div
        className={cx(
          'flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2',
          'transition-opacity duration-150 ease-standard',
          dimmed && 'opacity-40',
        )}
      >
        {empty ? (
          <EmptySlot dropTarget={dropTarget}>{t(dropTarget ? 'board.dropHere' : 'board.noTickets')}</EmptySlot>
        ) : (
          children
        )}
        {footer}
      </div>
    </section>
  );
}
