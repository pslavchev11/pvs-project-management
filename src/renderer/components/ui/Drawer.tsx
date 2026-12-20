import { Dialog as D } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from './IconButton';
import { CloseIcon } from './icons';

export interface DrawerProps {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  trigger?: ReactElement;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  /** Where focus goes on close when there is no trigger (call preventDefault, then focus it yourself). */
  onCloseAutoFocus?(event: Event): void;
  /** `lg` for the ticket drawer. */
  size?: 'md' | 'lg';
  /** Content between the title row and the scrolling body (a status line). */
  header?: ReactNode;
}

/**
 * A panel docked to the right edge (the ticket drawer). Same focus rules as Dialog. Escape closes it, except inside
 * an element marked `data-own-escape` (a field with an edit to undo), which handles Escape itself.
 */
export function Drawer({
  title,
  description,
  children,
  footer,
  trigger,
  open,
  onOpenChange,
  onCloseAutoFocus,
  size = 'md',
  header,
}: DrawerProps) {
  const { t } = useTranslation();
  return (
    <D.Root {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 animate-fade-in bg-scrim" />
        <D.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
          onEscapeKeyDown={(e) => {
            // Radix listens on document in the capture phase, before React's handlers: decide here.
            if (e.target instanceof Element && e.target.closest('[data-own-escape]')) e.preventDefault();
          }}
          className={`fixed inset-y-0 right-0 z-50 flex ${size === 'lg' ? 'w-[min(40rem,100vw)]' : 'w-[min(30rem,100vw)]'} animate-drawer-in flex-col border-l border-border bg-bg-raised text-fg shadow-overlay`}
        >
          <div className="flex items-start gap-4 border-b border-border px-6 py-4">
            <div className="min-w-0 flex-1">
              <D.Title className="text-title text-fg">{title}</D.Title>
              {description && (
                <D.Description className="mt-0.5 text-body text-fg-secondary">{description}</D.Description>
              )}
            </div>
            <D.Close asChild>
              <IconButton label={t('ui.close')} tooltip={false} size="sm" className="-mr-2">
                <CloseIcon />
              </IconButton>
            </D.Close>
          </div>
          {header}
          <div className="min-h-0 flex-1 overflow-auto px-6 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border px-6 py-4">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
