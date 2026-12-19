import type { ReactNode } from 'react';
import { cx } from './cx';

export interface BannerProps {
  title?: ReactNode;
  children: ReactNode;
  icon?: ReactNode;
  /** One action at the end (a Button). */
  action?: ReactNode;
  className?: string;
}

/** A full-width notice (the weekly report). Text wraps to as many lines as it needs; the action never shrinks. */
export function Banner({ title, children, icon, action, className }: BannerProps) {
  return (
    <section className={cx('flex items-center gap-3 rounded-lg bg-bg-banner px-4 py-3 text-body text-fg', className)}>
      {icon && <span className="shrink-0 self-start pt-0.5 text-accent">{icon}</span>}
      <div className="min-w-0 flex-1">
        {title && <h2 className="text-label font-semibold text-fg">{title}</h2>}
        <div className="text-fg-secondary">{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </section>
  );
}
