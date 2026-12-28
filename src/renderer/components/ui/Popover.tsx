import { Popover as P } from 'radix-ui';
import { type ReactElement, type ReactNode, useId } from 'react';

export interface PopoverProps {
  /** One element that takes a ref (a button). Focus returns to it on close. */
  trigger: ReactElement;
  title: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?(open: boolean): void;
}

/** A small non-modal panel next to its trigger: Escape or a click elsewhere closes it. */
export function Popover({ trigger, title, children, open, onOpenChange }: PopoverProps) {
  const titleId = useId();
  return (
    <P.Root {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content
          aria-labelledby={titleId}
          sideOffset={6}
          collisionPadding={8}
          // The trigger may move without a scroll event: the Workflow canvas pans and zooms with a transform.
          updatePositionStrategy="always"
          className="z-50 w-80 max-w-[calc(100vw-1rem)] animate-fade-in rounded-lg border border-border bg-bg-raised p-4 text-fg shadow-overlay"
        >
          <h2 id={titleId} className="text-heading text-fg">
            {title}
          </h2>
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
