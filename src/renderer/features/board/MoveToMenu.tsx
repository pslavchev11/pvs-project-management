import { useTranslation } from 'react-i18next';
import type { Ticket, TicketDetails } from '../../../shared/api';
import type { Status } from '../../../shared/workflow/statuses';
import { cx, Menu, type MenuItem, STATUS_DOT } from '../../components/ui';
import { useTicketDetails } from '../../data/queries';
import { noStepText, refusalText } from '../../lib/labels';
import type { MoveSpec } from './moves';

/** The columns a card may go to, and the dimmed ones with the reason, as menu items. */
export function moveItems(
  t: Parameters<typeof refusalText>[0],
  details: TicketDetails,
  statuses: readonly Status[],
  onPick: (spec: Omit<MoveSpec, 'via'>) => void,
): MenuItem[] {
  const { ticket, drops } = details;
  return statuses
    .filter((s) => s !== ticket.status)
    .map((status): MenuItem => {
      const target = drops.targets.find((d) => d.status === status);
      const refused = drops.refused.find((d) => d.status === status);
      return {
        key: status,
        label: t(`status.${status}`),
        icon: <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', STATUS_DOT[status])} />,
        disabled: !target,
        hint: target
          ? target.mode === 'request'
            ? t('board.move.request')
            : undefined
          : refused
            ? refusalText(t, refused.refusal)
            : noStepText(t, ticket.status, status),
        onSelect: () => {
          if (!target) return;
          onPick({
            ticket,
            action: target.action,
            to: status,
            requires: target.requires,
            mode: target.mode,
            optimistic: target.optimistic,
            expectedVersion: ticket.version,
            pr: details.pr,
          });
        },
      };
    });
}

/**
 * The keyboard and screen-reader alternative to dragging: focus a card, press M, pick a column. Lists the same
 * targets as the drag (the engine's drop targets); the others are listed disabled with the reason.
 */
export function MoveToMenu({
  ticket,
  statuses,
  open,
  onOpenChange,
  onPick,
}: {
  ticket: Ticket;
  statuses: readonly Status[];
  open: boolean;
  onOpenChange(open: boolean): void;
  onPick(spec: Omit<MoveSpec, 'via'>): void;
}) {
  const { t } = useTranslation();
  const details = useTicketDetails(open ? ticket.id : null);
  // A cached copy may pair a new status with the old drop targets (patchTicket keeps them): list only fresh ones.
  const items = details.data && !details.isStale ? moveItems(t, details.data, statuses, onPick) : [];
  return (
    <Menu
      open={open}
      onOpenChange={onOpenChange}
      label={t('board.move.label', { key: ticket.key })}
      items={items}
      empty={details.isError ? t('errors.notFound') : t('board.move.loading')}
      onCloseAutoFocus={(e) => {
        // Back to the card, not to the hidden anchor; unless the pick opened a dialog, which owns focus now.
        e.preventDefault();
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
        document.querySelector<HTMLElement>(`[data-ticket-id="${CSS.escape(ticket.id)}"][tabindex]`)?.focus();
      }}
      trigger={
        // An anchor for the menu's position only: the card is what users focus, and M opens this.
        <span aria-hidden="true" tabIndex={-1} className="pointer-events-none absolute top-2 right-2 size-0" />
      }
    />
  );
}
