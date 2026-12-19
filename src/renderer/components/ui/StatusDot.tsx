import { useTranslation } from 'react-i18next';
import type { Status } from '../../../shared/workflow/statuses';
import { cx } from './cx';

/** Status colours are for the dot only; the label is fg-secondary (DESIGN.md, The Dot Not Text Rule). */
export const STATUS_DOT: Record<Status, string> = {
  submitted: 'bg-status-submitted',
  needs_info: 'bg-status-needs-info',
  backlog: 'bg-status-backlog',
  ready: 'bg-status-ready',
  in_progress: 'bg-status-in-progress',
  needs_human: 'bg-status-needs-human',
  in_review: 'bg-status-in-review',
  done: 'bg-status-done',
  rejected: 'bg-fg-muted',
};

export interface StatusDotProps {
  status: Status;
  className?: string;
  /** Visually hide the label (it stays for screen readers). Only where the status name is already visible. */
  labelHidden?: boolean;
}

/** Always dot + label: never colour alone. The label truncates rather than pushing its row wider. */
export function StatusDot({ status, className, labelHidden = false }: StatusDotProps) {
  const { t } = useTranslation();
  return (
    <span data-status={status} className={cx('inline-flex min-w-0 items-center gap-2 text-label', className)}>
      <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', STATUS_DOT[status])} />
      <span className={labelHidden ? 'sr-only' : 'truncate text-fg-secondary'}>{t(`status.${status}`)}</span>
    </span>
  );
}
