import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Ticket } from '../../../shared/api';
import type { ActionId, Requirement } from '../../../shared/workflow/actions';
import { Button, Dialog } from '../../components/ui';

export interface ActionInputRequest {
  ticket: Ticket;
  action: ActionId;
  field: Requirement;
}

export interface ActionInputDialogProps {
  request: ActionInputRequest | null;
  onSubmit(text: string): void;
  onCancel(): void;
  /** Where focus goes once it has closed (see Dialog). */
  onCloseAutoFocus?(event: Event): void;
}

/** Text for ask_for_info, answered, rework and request_changes. Empty or whitespace-only text cannot be sent. */
export function ActionInputDialog({ request, onSubmit, onCancel, onCloseAutoFocus }: ActionInputDialogProps) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const fieldId = useId();
  const reasonId = useId();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new request starts with an empty field
  useEffect(() => setText(''), [request]);

  const action = request?.action ?? 'ask_for_info';
  const empty = text.trim() === '';
  const submit = () => {
    if (!empty) onSubmit(text.trim());
  };

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => !open && onCancel()}
      {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      title={t(`actionInput.${action}.title`, { defaultValue: t('actionInput.default.title') })}
      description={request ? `${request.ticket.key} · ${request.ticket.title}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {t('actionInput.cancel')}
          </Button>
          <Button
            variant="primary"
            aria-disabled={empty || undefined}
            aria-describedby={empty ? reasonId : undefined}
            onClick={submit}
          >
            {t(`actionInput.${action}.submit`, { defaultValue: t('actionInput.default.submit') })}
          </Button>
          <span id={reasonId} className="sr-only">
            {request ? t(`refusal.missing.${request.field}`) : ''}
          </span>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor={fieldId} className="text-label text-fg">
          {t(`actionInput.${action}.label`, { defaultValue: t('actionInput.default.label') })}
        </label>
        <textarea
          id={fieldId}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
          rows={5}
          required
          data-autofocus
          className="mt-1.5 block w-full resize-y rounded-md border border-border-control bg-bg-control px-3 py-2 text-body text-fg placeholder:text-fg-muted"
          placeholder={t(`actionInput.${action}.placeholder`, { defaultValue: '' })}
        />
        <p className="mt-1.5 text-caption text-fg-muted">{t('actionInput.shortcut')}</p>
      </form>
    </Dialog>
  );
}
