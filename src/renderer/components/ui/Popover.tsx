import { Popover as P } from 'radix-ui';
import { type ReactNode, useEffect, useId, useMemo, useRef } from 'react';

export interface PopoverProps {
  /** The element it points at, and that gets the focus back; null while closed. */
  anchor: HTMLElement | null;
  onClose(): void;
  title: ReactNode;
  children: ReactNode;
  /** Elements that open it themselves, as a selector: a click on one moves the popover instead of closing it. */
  openers: string;
}

/**
 * A small non-modal panel next to `anchor`: Escape or a click elsewhere closes it. One popover serves many openers
 * by changing its anchor; one per opener would take the focus from each other when the user goes from one to the next.
 */
export function Popover({ anchor, onClose, title, children, openers }: PopoverProps) {
  const titleId = useId();
  const virtualRef = useMemo(() => ({ current: anchor as HTMLElement }), [anchor]);
  // Closing clears the anchor before the focus goes back to it.
  const lastAnchor = useRef(anchor);
  useEffect(() => {
    if (anchor) lastAnchor.current = anchor;
  }, [anchor]);
  return (
    <P.Root open={anchor !== null} onOpenChange={(open) => !open && onClose()}>
      {anchor && <P.Anchor virtualRef={virtualRef} />}
      <P.Portal>
        <P.Content
          aria-labelledby={titleId}
          sideOffset={6}
          collisionPadding={8}
          // The anchor may move without a scroll event: the Workflow canvas pans and zooms with a transform.
          updatePositionStrategy="always"
          onInteractOutside={(e) => {
            if (e.target instanceof Element && e.target.closest(openers)) e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // Not when a click elsewhere has already given the focus to something else.
            if (document.activeElement === document.body) lastAnchor.current?.focus({ preventScroll: true });
          }}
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
