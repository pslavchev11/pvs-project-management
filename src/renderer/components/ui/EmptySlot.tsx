import type { ReactNode } from 'react';
import { cx } from './cx';

export interface EmptySlotProps {
  children: ReactNode;
  /** A ticket is being dragged and can be dropped here: a dashed outline marks the target. */
  dropTarget?: boolean;
  /** The column cannot take the ticket being dragged. Faded and marked inactive. */
  dimmed?: boolean;
  className?: string;
}

/**
 * The "No tickets" placeholder in a column, on the column's own surface (not a card inside it). While dragging it
 * becomes the drop target.
 */
export function EmptySlot({ children, dropTarget = false, dimmed = false, className }: EmptySlotProps) {
  return (
    <div
      aria-disabled={dimmed || undefined}
      data-drop-target={dropTarget || undefined}
      className={cx(
        'flex min-h-16 items-center justify-center rounded-md px-4 py-4 text-center text-caption text-fg-muted',
        'transition-opacity duration-150 ease-standard',
        dropTarget && 'outline-1 -outline-offset-1 outline-border-control outline-dashed',
        dimmed && 'opacity-40',
        className,
      )}
    >
      {children}
    </div>
  );
}
