import type { HTMLAttributes } from 'react';
import { cx } from './cx';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  /** `attention`: a count that needs the user (amber). `neutral`: a quiet tag. */
  tone?: 'attention' | 'neutral';
  /** Shown as a number, capped at `max` ("99+"). Give the badge an aria-label that says what is counted. */
  count?: number;
  max?: number;
}

export function Badge({ tone = 'neutral', count, max = 99, className, children, ...rest }: BadgeProps) {
  const content = count === undefined ? children : count > max ? `${max}+` : String(count);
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
