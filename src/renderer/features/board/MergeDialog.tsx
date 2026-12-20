import { useTranslation } from 'react-i18next';
import type { MergeMethod, PrSummary, Ticket } from '../../../shared/api';
import { Button, Dialog } from '../../components/ui';

export interface MergeRequest {
  ticket: Ticket;
  pr: PrSummary | null;
  method: MergeMethod;
}

/**
 * "Merge PR #12 into main (squash)?" The card stays in In review, showing Merging…, until GitHub confirms: it is
 * never moved ahead of time.
 */
export function MergeDialog({
  request,
  onConfirm,
  onCancel,
  onCloseAutoFocus,
}: {
  request: MergeRequest | null;
  onConfirm(): void;
  onCancel(): void;
  /** Where focus goes once it has closed (see Dialog). */
  onCloseAutoFocus?(event: Event): void;
}) {
  const { t } = useTranslation();
  const pr = request?.pr;
  const method = request ? t(`review.methods.${request.method}`) : '';
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => !open && onCancel()}
      {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      title={
        pr ? t('merge.title', { number: pr.number, base: pr.baseBranch, method }) : t('merge.titleNoPr', { method })
      }
      description={request ? `${request.ticket.key} · ${request.ticket.title}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {t('actionInput.cancel')}
          </Button>
          <Button variant="primary" onClick={onConfirm}>
            {t('merge.confirm')}
          </Button>
        </>
      }
    >
      <p className="text-body text-fg-secondary">{t('merge.body')}</p>
    </Dialog>
  );
}
