import type { HTMLAttributes } from 'react';
import { cx } from './cx';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  /** `attention`: a count that needs the user (amber). `neutral`: a quiet tag. */
  tone?: 'attention' | 'neutral';
  /** Shown as a number, capped at `max` ("99+"). */
  count?: number;
  max?: number;
  /**
   * What screen readers hear instead of the bare number ("4 unread"). A span has no role, so aria-label on it is
   * ignored: this renders visually hidden text and hides the number from assistive tech.
   */
  label?: string;
}

export function Badge({ tone = 'neutral', count, max = 99, label, className, children, ...rest }: BadgeProps) {
  const shown = count === undefined ? children : count > max ? `${max}+` : String(count);
  const content = label ? (
    <>
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">{label}</span>
    </>
  ) : (
    shown
  );
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center justify-center whitespace-nowrap text-caption tabular-nums',
        tone === 'attention'
          ? 'h-4 min-w-4 rounded-full bg-badge-attention px-1 font-semibold leading-none text-on-badge-attention'
          : 'h-5 max-w-40 rounded-sm bg-bg-pill px-1.5 text-fg-secondary',
        className,
      )}
      {...rest}
    >
      {tone === 'neutral' ? <span className="truncate">{content}</span> : content}
    </span>
  );
}
