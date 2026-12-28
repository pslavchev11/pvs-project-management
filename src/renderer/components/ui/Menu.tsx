import { DropdownMenu as M } from 'radix-ui';
import { Fragment, type ReactElement, type ReactNode, useId } from 'react';
import { cx } from './cx';
import { CheckIcon } from './icons';

export interface MenuItem {
  key: string;
  label: ReactNode;
  /** A second line in caption type (e.g. why an item is off). */
  hint?: ReactNode;
  /** Leading visual (a status dot). */
  icon?: ReactNode;
  /** Shows a check and marks the item as the current choice. */
  checked?: boolean;
  disabled?: boolean;
  /** Starts a new group with this heading, set off by a line. */
  section?: string;
  onSelect(): void;
}

export interface MenuProps {
  /** One element that takes a ref (a button). */
  trigger: ReactElement;
  items: readonly MenuItem[];
  /** A heading above the items, also the menu's accessible name. */
  label?: string;
  /** Shown instead of the items when there are none. */
  empty?: ReactNode;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  align?: 'start' | 'end';
  /** Called instead of returning focus to the trigger, e.g. to focus the card the menu acted on. */
  onCloseAutoFocus?(event: Event): void;
  /** Extra content after the items (a link to settings). */
  footer?: ReactNode;
}

/** A dropdown menu on Radix: arrow keys, type-ahead, Escape, focus returns to the trigger. Styled with tokens only. */
export function Menu({
  trigger,
  items,
  label,
  empty,
  open,
  onOpenChange,
  align = 'start',
  onCloseAutoFocus,
  footer,
}: MenuProps) {
  const labelId = useId();
  return (
    <M.Root {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})} modal={false}>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content
          align={align}
          sideOffset={4}
          collisionPadding={8}
          // Radix names the menu after its trigger; the label says what the menu is for.
          {...(label ? { 'aria-labelledby': labelId } : {})}
          {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
          className="z-50 max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] min-w-48 max-w-80 animate-fade-in overflow-auto rounded-lg border border-border bg-bg-raised p-1 shadow-overlay"
        >
          {label && (
            <M.Label id={labelId} className="px-2 pt-1 pb-1.5 text-caption text-fg-muted">
              {label}
            </M.Label>
          )}
          {items.length === 0 && empty && <div className="px-2 py-2 text-caption text-fg-muted">{empty}</div>}
          {items.map((item) => (
            <Fragment key={item.key}>
              {item.section && (
                <>
                  <M.Separator className="my-1 h-px bg-border" />
                  <M.Label className="px-2 pt-1 pb-1.5 text-caption text-fg-muted">{item.section}</M.Label>
                </>
              )}
              <M.Item
                disabled={item.disabled}
                onSelect={item.onSelect}
                aria-current={item.checked || undefined}
                className={cx(
                  'relative flex min-h-8 cursor-default select-none items-center gap-2 rounded-sm py-1 pr-3 pl-8 text-label text-fg outline-none',
                  'data-highlighted:bg-bg-control-hover data-disabled:cursor-not-allowed data-disabled:opacity-50',
                )}
              >
                {item.checked && (
                  <span className="absolute left-2 text-accent">
                    <CheckIcon size="sm" />
                  </span>
                )}
                {item.icon}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{item.label}</span>
                  {item.hint && <span className="text-caption text-fg-muted">{item.hint}</span>}
                </span>
              </M.Item>
            </Fragment>
          ))}
          {footer && (
            <>
              <M.Separator className="my-1 h-px bg-border" />
              {footer}
            </>
          )}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

/** A link item for a Menu footer. */
export function MenuLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <M.Item asChild>
      <a
        href={href}
        className="flex min-h-8 cursor-default select-none items-center rounded-sm px-2 text-label text-accent outline-none data-highlighted:bg-bg-control-hover"
      >
        {children}
      </a>
    </M.Item>
  );
}
