import type { ReactNode } from 'react';
import { cx } from './cx';

export interface BannerProps {
  title?: ReactNode;
  children: ReactNode;
  icon?: ReactNode;
  /** One action at the end (a Button). */
  action?: ReactNode;
  /** Heading level of the title in the page outline. */
  titleLevel?: 2 | 3;
  className?: string;
}

/** A full-width notice (the weekly report). Text wraps to as many lines as it needs; the action never shrinks. */
export function Banner({ title, children, icon, action, titleLevel = 2, className }: BannerProps) {
  const Title = titleLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={cx('flex items-center gap-3 rounded-lg bg-bg-banner px-4 py-3 text-body text-fg', className)}>
      {icon && <span className="shrink-0 self-start pt-0.5 text-accent">{icon}</span>}
      <div className="min-w-0 flex-1">
        {title && <Title className="text-label font-semibold text-fg">{title}</Title>}
        <div className="text-fg-secondary">{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </section>
  );
}
