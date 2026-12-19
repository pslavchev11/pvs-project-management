import type { ReactNode } from 'react';
import { cx } from './cx';

export interface EmptySlotProps {
  children: ReactNode;
  /** The column cannot take the ticket being dragged. Faded and marked inactive. */
  dimmed?: boolean;
  className?: string;
}

/** The "No tickets" placeholder in a column, and the drop target while dragging. */
export function EmptySlot({ children, dimmed = false, className }: EmptySlotProps) {
  return (
    <div
      aria-disabled={dimmed || undefined}
      data-dimmed={dimmed || undefined}
      className={cx(
        'flex min-h-16 items-center justify-center rounded-md border border-dashed border-border-control px-4 py-4',
        'text-center text-caption text-fg-muted transition-opacity duration-150 ease-standard',
        dimmed && 'opacity-40',
        className,
      )}
    >
      {children}
    </div>
  );
}
