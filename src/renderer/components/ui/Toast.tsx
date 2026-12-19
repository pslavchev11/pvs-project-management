import { Toast as T } from 'radix-ui';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from './cx';
import { IconButton } from './IconButton';
import { CloseIcon, ErrorIcon, SuccessIcon } from './icons';

export interface ToastInput {
  title: string;
  description?: string;
  tone?: 'success' | 'danger';
}

type Notify = (toast: ToastInput) => void;
const ToastContext = createContext<Notify | null>(null);

/** Mount once near the root (App does). Toasts stack bottom right and are announced politely. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [toasts, setToasts] = useState<(ToastInput & { id: number })[]>([]);
  const notify = useCallback<Notify>(
    (toast) => setToasts((all) => [...all, { ...toast, id: Date.now() + Math.random() }]),
    [],
  );
  const remove = (id: number) => setToasts((all) => all.filter((x) => x.id !== id));
  const value = useMemo(() => notify, [notify]);

  return (
    <T.Provider swipeDirection="right" duration={6000} label={t('ui.notifications')}>
      <ToastContext.Provider value={value}>{children}</ToastContext.Provider>
      {toasts.map((toast) => (
        <T.Root
          key={toast.id}
          onOpenChange={(open) => !open && remove(toast.id)}
          className="flex animate-toast-in items-start gap-3 rounded-lg border border-border bg-bg-raised p-3 shadow-overlay"
        >
          <span className={cx('shrink-0', toast.tone === 'danger' ? 'text-danger' : 'text-success')}>
            {toast.tone === 'danger' ? <ErrorIcon /> : <SuccessIcon />}
          </span>
          <div className="min-w-0 flex-1">
            <T.Title className="text-label text-fg">{toast.title}</T.Title>
            {toast.description && (
              <T.Description className="mt-0.5 text-caption text-fg-secondary">{toast.description}</T.Description>
            )}
          </div>
          <T.Close asChild>
            <IconButton label={t('ui.close')} tooltip={false} size="sm" className="-mt-1 -mr-1">
              <CloseIcon size="sm" />
            </IconButton>
          </T.Close>
        </T.Root>
      ))}
      <T.Viewport className="fixed right-4 bottom-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 outline-none" />
    </T.Provider>
  );
}

export function useToast(): Notify {
  const notify = useContext(ToastContext);
  if (!notify) throw new Error('useToast outside ToastProvider');
  return notify;
}
