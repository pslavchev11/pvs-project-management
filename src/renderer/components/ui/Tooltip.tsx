import { Tooltip as T } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';

/** Mount once near the root (App does). */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <T.Provider delayDuration={400} skipDelayDuration={200}>
      {children}
    </T.Provider>
  );
}

export interface TooltipProps {
  content: ReactNode;
  /** One element that takes a ref and DOM props (a button or link). */
  children: ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
}

/** Shows on hover after a short delay and on keyboard focus; Escape closes it. Never the only place a name lives. */
export function Tooltip({ content, children, side = 'bottom' }: TooltipProps) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-50 max-w-64 animate-fade-in rounded-md border border-border bg-bg-raised px-2 py-1 text-caption text-fg shadow-overlay"
        >
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
