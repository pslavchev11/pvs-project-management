import { useTranslation } from 'react-i18next';
import type { MergeMethod, PrSummary, Ticket } from '../../../shared/api';
import { Button, Dialog } from '../../components/ui';

export interface MergeRequest {
  ticket: Ticket;
  pr: PrSummary | null;
  method: MergeMethod;
}

/**
 * "Merge PR #12 into main (squash)?", or for a draft "Mark ready for review and merge?". What GitHub holds against the
 * merge is listed; it has the last word, since a check may have finished meanwhile. The card stays in In review, showing Merging…, until GitHub confirms: it is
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
  // The draft is what the button takes care of.
  const reasons = pr && !pr.canMerge ? pr.reasons.filter((r) => r !== 'DRAFT') : [];
  const method = request ? t(`review.methods.${request.method}`) : '';
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => !open && onCancel()}
      {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      title={
        pr
          ? t(pr.draft ? 'merge.titleDraft' : 'merge.title', { number: pr.number, base: pr.baseBranch, method })
          : t('merge.titleNoPr', { method })
      }
      description={request ? `${request.ticket.key} · ${request.ticket.title}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {t('actionInput.cancel')}
          </Button>
          <Button variant="primary" onClick={onConfirm}>
            {t(pr?.draft ? 'merge.confirmDraft' : 'merge.confirm')}
          </Button>
        </>
      }
    >
      <p className="text-body text-fg-secondary">{t('merge.body')}</p>
      {reasons.length > 0 && (
        <ul className="mt-3 list-disc pl-5 text-body text-fg" aria-label={t('review.blockers')}>
          {reasons.map((r) => (
            <li key={r}>{t(`review.reasons.${r}`)}</li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
