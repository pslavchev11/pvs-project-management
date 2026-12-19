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
}

/** A panel docked to the right edge (the ticket drawer). Same focus rules as Dialog. */
export function Drawer({ title, description, children, footer, trigger, open, onOpenChange }: DrawerProps) {
  const { t } = useTranslation();
  return (
    <D.Root {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 animate-fade-in bg-scrim" />
        <D.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className="fixed inset-y-0 right-0 z-50 flex w-[min(30rem,100vw)] animate-drawer-in flex-col rounded-l-xl border-l border-border bg-bg-raised text-fg shadow-overlay"
        >
          <div className="flex items-start gap-4 border-b border-border px-6 py-4">
            <div className="min-w-0 flex-1">
              <D.Title className="text-heading text-fg">{title}</D.Title>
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
          <div className="min-h-0 flex-1 overflow-auto px-6 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border px-6 py-4">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
