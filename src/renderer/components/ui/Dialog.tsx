import { Dialog as D } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from './IconButton';
import { CloseIcon } from './icons';

export interface DialogProps {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons, right-aligned; put the primary action last. */
  footer?: ReactNode;
  /** The element that opens it (a Button). Omit when `open` is controlled from elsewhere. */
  trigger?: ReactElement;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  /** `lg` for forms (New ticket); `md` for confirmations. */
  size?: 'md' | 'lg';
}

/** Modal: focus is trapped and returns to the trigger, Escape and the close button dismiss it. */
export function Dialog({
  title,
  description,
  children,
  footer,
  trigger,
  open,
  onOpenChange,
  size = 'md',
}: DialogProps) {
  const { t } = useTranslation();
  return (
    <D.Root {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 animate-fade-in bg-scrim" />
        <D.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={`fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-4rem)] ${size === 'lg' ? 'w-[min(40rem,calc(100vw-2rem))]' : 'w-[min(32rem,calc(100vw-2rem))]'} -translate-x-1/2 -translate-y-1/2 animate-dialog-in flex-col rounded-xl border border-border bg-bg-raised p-6 text-fg shadow-overlay`}
        >
          <div className="flex items-start gap-4">
            <D.Title className="min-w-0 flex-1 text-heading text-fg">{title}</D.Title>
            <D.Close asChild>
              <IconButton label={t('ui.close')} tooltip={false} size="sm" className="-mt-1 -mr-2">
                <CloseIcon />
              </IconButton>
            </D.Close>
          </div>
          {description && <D.Description className="mt-1 text-body text-fg-secondary">{description}</D.Description>}
          {children && <div className="-mx-1 mt-3 min-h-0 overflow-auto px-1 py-1">{children}</div>}
          {footer && <div className="mt-6 flex flex-wrap justify-end gap-2">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
