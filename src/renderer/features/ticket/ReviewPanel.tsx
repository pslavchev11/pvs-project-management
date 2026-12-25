import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MERGE_METHODS, type MergeMethod, type TicketDetails } from '../../../shared/api';
import { isAllowedExternalUrl } from '../../../shared/external-url';
import { useApi } from '../../app/preferences';
import { Badge, Button, ExternalIcon, RefreshIcon, Segmented, Tooltip } from '../../components/ui';
import { useAgentCall, usePrRefresh } from '../../data/agents';
import type { Pending } from '../../data/writes';
import { refusalText } from '../../lib/labels';
import type { MoveSpec } from '../board/moves';
import { settingsErrorText } from '../settings/errors';

/**
 * In review: the PR (title and link, +/− and files, checks, why it cannot merge yet), Merge with its method, and
 * Request changes ("What should the agent change?"). Opening it reads the PR from GitHub again. A PR closed without a
 * merge can be reopened, or the ticket marked done.
 */
export function ReviewPanel({
  details,
  pending,
  onMove,
}: {
  details: TicketDetails;
  pending: Pending | undefined;
  onMove(spec: Omit<MoveSpec, 'via'>): void;
}) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const { ticket, pr } = details;
  const fresh = usePrRefresh(ticket.id);
  const { busy, send } = useAgentCall(ticket.id);
  const [method, setMethod] = useState<MergeMethod>(pr?.mergeMethod ?? 'squash');
  const reasonId = useId();
  const merge = details.actions.find((a) => a.action === 'merge_pr');
  const changes = details.actions.find((a) => a.action === 'request_changes');

  const done = details.actions.find((a) => a.action === 'mark_done');
  const closed = pr !== null && pr.state !== 'open';
  // Why Merge is off: GitHub's reasons first, then the engine's refusal (no open PR). A draft alone does not block:
  // Merge offers to mark it ready.
  const blockers =
    pr && !pr.canMerge ? pr.reasons.filter((r) => r !== 'DRAFT').map((r) => t(`review.reasons.${r}`)) : [];
  const mergeable = pr !== null && (pr.canMerge || (pr.draft && blockers.length === 0));
  const mergeBlocked = !mergeable || !merge || merge.refusal !== null;
  const mergeReason = !pr
    ? t('review.noPr')
    : blockers.length > 0
      ? blockers.join(' · ')
      : merge?.refusal
        ? refusalText(t, merge.refusal)
        : !mergeable
          ? t('review.cannotMerge')
          : '';

  const pick = (action: NonNullable<typeof merge>) =>
    onMove({
      ticket,
      action: action.action,
      to: action.to,
      requires: action.requires,
      mode: action.mode,
      optimistic: action.optimistic,
      expectedVersion: ticket.version,
      pr,
      method,
    });

  return (
    <section aria-labelledby={`review-${ticket.id}`} data-testid="review-panel" className="rounded-lg bg-bg-column p-3">
      <h3 id={`review-${ticket.id}`} className="text-heading text-fg">
        {t('review.title')}
      </h3>
      {pr ? (
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <p className="min-w-0 flex-1 text-body text-fg">
              <span className="text-fg-secondary tabular-nums">#{pr.number}</span> {pr.title}
              {pr.draft && <Badge className="ml-2">{t('review.draft')}</Badge>}
              {closed && <Badge className="ml-2">{t(`review.states.${pr.state}`)}</Badge>}
            </p>
            {isAllowedExternalUrl(pr.url) && (
              <Button
                size="sm"
                variant="ghost"
                icon={<ExternalIcon size="sm" />}
                onClick={() => void api.invoke('app.openExternal', { url: pr.url })}
              >
                {t('review.openOnGitHub')}
              </Button>
            )}
          </div>
          <p className="font-mono text-mono text-fg-secondary">
            {pr.headBranch} → {pr.baseBranch}
          </p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-fg-secondary tabular-nums">
            <li>
              <span className="text-success">+{pr.additions}</span> <span className="text-danger">−{pr.deletions}</span>
            </li>
            <li>{t('review.files', { count: pr.changedFiles })}</li>
            <li>
              {t('review.checks', {
                passed: pr.checks.passed,
                failed: pr.checks.failed,
                pending: pr.checks.pending,
              })}
            </li>
          </ul>
          {pr.updatedBy && (
            <p className="text-caption text-fg-secondary">
              {t(`review.updatedBy.${pr.updatedBy.kind}`, { attempt: pr.updatedBy.attempt })}
            </p>
          )}
          {!closed && blockers.length > 0 && (
            <ul className="list-disc pl-5 text-caption text-fg-secondary" aria-label={t('review.blockers')}>
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="mt-1 text-body text-fg-secondary">{t('review.noPr')}</p>
      )}
      {fresh.isError && (
        <p role="alert" className="mt-2 text-caption text-danger">
          {t('review.refreshFailed', { message: settingsErrorText(t, fresh.error, i18n.language) })}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {pr && !closed && (
          <Segmented<MergeMethod>
            size="sm"
            label={t('review.method')}
            value={method}
            onValueChange={setMethod}
            options={MERGE_METHODS.map((m) => ({ value: m, label: t(`review.methods.${m}`) }))}
          />
        )}
        {closed ? (
          <>
            {pr.state === 'closed' && (
              <Button
                variant="primary"
                size="sm"
                loading={busy === 'agents.reopenPr'}
                onClick={() => void send('agents.reopenPr', { ticketId: ticket.id })}
              >
                {t('review.reopen')}
              </Button>
            )}
            {done && done.refusal === null && (
              <Button size="sm" onClick={() => pick(done)}>
                {t('actions.mark_done')}
              </Button>
            )}
          </>
        ) : (
          <>
            <Tooltip content={mergeReason || t('review.merge')}>
              <Button
                variant="primary"
                size="sm"
                loading={pending === 'merging'}
                aria-disabled={mergeBlocked || undefined}
                aria-describedby={mergeBlocked ? reasonId : undefined}
                onClick={() => merge && !mergeBlocked && pick(merge)}
              >
                {t('review.merge')}
              </Button>
            </Tooltip>
            <span id={reasonId} className="sr-only">
              {mergeReason}
            </span>
          </>
        )}
        {changes && (
          <Button
            size="sm"
            aria-disabled={changes.refusal !== null || undefined}
            title={changes.refusal ? refusalText(t, changes.refusal) : undefined}
            onClick={() => changes.refusal === null && pick(changes)}
          >
            {t('actions.request_changes')}
          </Button>
        )}
        {pr && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            icon={<RefreshIcon size="sm" />}
            loading={fresh.isFetching}
            onClick={() => void fresh.refetch()}
          >
            {t('review.refresh')}
          </Button>
        )}
      </div>
    </section>
  );
}
