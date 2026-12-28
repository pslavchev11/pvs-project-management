/**
 * The agent's run on this ticket: what it is doing, its question, why it stopped, what it cost, and the buttons that
 * state allows. Earlier attempts are listed underneath.
 */
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isActiveState } from '../../../shared/agents';
import type { ActionOption, AgentRun, TicketDetails } from '../../../shared/api';
import { isAllowedExternalUrl } from '../../../shared/external-url';
import { useApi } from '../../app/preferences';
import { AgentIcon, Badge, Button, cx, Dialog, ExternalIcon, Spinner } from '../../components/ui';
import { useAgentCall, useAgentRuns } from '../../data/agents';
import { fullTime, relativeTime } from '../../lib/time';
import { formatCost, formatDuration, isDrained, isFinishable, isResumable, runReason, runTitle } from '../agent/runs';
import { ClarifyForm } from './ClarifyForm';

const needsAttention = (run: AgentRun): boolean =>
  run.state === 'waiting' ||
  run.state === 'interrupted' ||
  run.state === 'stopped' ||
  run.state === 'error' ||
  (run.state === 'paused' && !isDrained(run)) ||
  run.problem !== null;

const Fact = ({ label, value }: { label: string; value: ReactNode }) => (
  <div className="contents">
    <dt className="text-fg-muted">{label}</dt>
    <dd className="text-fg-secondary">{value}</dd>
  </div>
);

function PrLink({ run }: { run: AgentRun }) {
  const { t } = useTranslation();
  const api = useApi();
  const { prNumber, prUrl } = run;
  if (prNumber === null) return null;
  if (!prUrl || !isAllowedExternalUrl(prUrl)) return <>#{prNumber}</>;
  return (
    <button
      type="button"
      className="text-accent underline-offset-2 hover:underline"
      aria-label={t('agentPanel.openPr', { number: prNumber })}
      onClick={() => void api.invoke('app.openExternal', { url: prUrl })}
    >
      #{prNumber}
    </button>
  );
}

function Attempts({ runs }: { runs: readonly AgentRun[] }) {
  const { t, i18n } = useTranslation();
  if (runs.length === 0) return null;
  return (
    <div className="mt-3 border-t border-border pt-3">
      <h4 className="text-caption font-semibold text-fg-muted">{t('agentPanel.earlier')}</h4>
      <ul className="mt-1 flex flex-col gap-1 text-caption text-fg-secondary tabular-nums" data-testid="agent-attempts">
        {runs.map((r) => (
          <li key={r.id} className="flex flex-wrap gap-x-3">
            <span>{t('agentPanel.attempt', { number: r.attempt })}</span>
            <span>{runTitle(t, r)}</span>
            {r.costUsd > 0 && <span>{formatCost(r.costUsd, i18n.language)}</span>}
            {r.activeMs > 0 && <span>{formatDuration(t, r.activeMs)}</span>}
            <time dateTime={r.requestedAt} title={fullTime(r.requestedAt, i18n.language)} className="text-fg-muted">
              {relativeTime(r.requestedAt, i18n.language)}
            </time>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AgentPanel({ details, onRetry }: { details: TicketDetails; onRetry(action: ActionOption): void }) {
  const { t, i18n } = useTranslation();
  const { ticket } = details;
  const runs = useAgentRuns(ticket.id);
  const { busy, send } = useAgentCall(ticket.id);
  const [stopping, setStopping] = useState(false);
  const run = runs.data?.[0];
  const retry = details.actions.find((a) => a.action === 'retry');
  const active = run !== undefined && isActiveState(run.state);
  const reason = run ? runReason(t, run, i18n.language) : null;
  const question = run?.question ?? null;

  const retryLabel = !run
    ? t('actions.retry')
    : isResumable(run)
      ? t('agentPanel.resume')
      : isFinishable(run)
        ? t(`agentPanel.finish.${run.problem}`)
        : t('agentPanel.startOver');

  const stop = () => {
    // Out of the queue costs nothing; ending a run that has worked cannot be undone.
    if (run?.state === 'queued') void send('agents.stop', { ticketId: ticket.id });
    else setStopping(true);
  };

  const facts: [string, string | null][] = run
    ? [
        [t('agentPanel.cost'), run.costUsd > 0 ? formatCost(run.costUsd, i18n.language) : null],
        [t('agentPanel.time'), run.activeMs > 0 ? formatDuration(t, run.activeMs) : null],
      ]
    : [
        [t('agentPanel.askFirst'), t(ticket.agentAskQuestions ? 'agentPanel.yes' : 'agentPanel.no')],
        [t('agentPanel.prMode'), t(`newTicket.prModes.${ticket.agentPrMode}`)],
      ];

  return (
    <section
      aria-labelledby={`agent-${ticket.id}`}
      data-testid="agent-panel"
      data-state={run?.state ?? 'none'}
      className="rounded-lg border border-dashed border-group-agent-border bg-group-agent-bg p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`agent-${ticket.id}`} className="flex items-center gap-2 text-heading text-fg">
          <AgentIcon size="sm" className="text-fg-secondary" />
          {t('agentPanel.title')}
        </h3>
        {run && run.attempt > 1 && <Badge>{t('agentPanel.attempt', { number: run.attempt })}</Badge>}
        {run?.mock && <Badge>{t('agentPanel.mock')}</Badge>}
      </div>

      <p
        role="status"
        className={cx(
          'mt-1 flex items-center gap-2 text-body',
          run && needsAttention(run) ? 'font-semibold text-danger' : 'text-fg-secondary',
        )}
      >
        {run && (run.state === 'running' || run.state === 'starting') && <Spinner />}
        {run ? runTitle(t, run) : t('agentPanel.notStarted')}
      </p>
      {reason && <p className="mt-1 text-body text-pretty text-fg-secondary">{reason}</p>}
      {run?.errorText && (
        <p className="mt-2 max-h-40 overflow-auto rounded-md bg-bg-column px-3 py-2 font-mono text-mono whitespace-pre-wrap text-fg-secondary [overflow-wrap:anywhere]">
          {run.errorText}
        </p>
      )}

      {question && (
        <div className="mt-3">
          {question.answerable ? (
            <ClarifyForm
              key={question.id}
              question={question}
              busy={busy === 'agents.answer'}
              onSubmit={(answers) =>
                void send('agents.answer', { ticketId: ticket.id, questionId: question.id, answers })
              }
            />
          ) : (
            <p className="text-body text-fg">{t('agentPanel.answerInWorca')}</p>
          )}
        </div>
      )}

      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-caption tabular-nums">
        {facts.map(([label, value]) => value !== null && <Fact key={label} label={label} value={value} />)}
        {run?.branch && (
          <Fact
            label={t('agentPanel.branch')}
            value={<span className="break-all font-mono text-mono">{run.branch}</span>}
          />
        )}
        {run && run.prNumber !== null && <Fact label={t('agentPanel.pr')} value={<PrLink run={run} />} />}
      </dl>

      {(retry || run) && (
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
          {retry && run?.state !== 'waiting' && (
            <Button size="sm" variant="primary" onClick={() => onRetry(retry)}>
              {retryLabel}
            </Button>
          )}
          {run?.hasPipeline && (
            <Button
              size="sm"
              variant={question && !question.answerable ? 'primary' : 'secondary'}
              icon={<ExternalIcon size="sm" />}
              loading={busy === 'agents.openInWorca'}
              onClick={() => void send('agents.openInWorca', { ticketId: ticket.id })}
            >
              {t('agentPanel.openInWorca')}
            </Button>
          )}
          {active && run.state !== 'starting' && (
            <Button size="sm" variant="danger" loading={busy === 'agents.stop'} onClick={stop}>
              {t(run.state === 'queued' ? 'agentPanel.leaveQueue' : 'agentPanel.stop')}
            </Button>
          )}
        </div>
      )}

      <Attempts runs={runs.data?.slice(1) ?? []} />

      <Dialog
        open={stopping}
        onOpenChange={(open) => !open && setStopping(false)}
        title={t('agentPanel.stopTitle', { key: ticket.key })}
        footer={
          <>
            <Button variant="ghost" onClick={() => setStopping(false)}>
              {t('actionInput.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setStopping(false);
                void send('agents.stop', { ticketId: ticket.id });
              }}
            >
              {t('agentPanel.stop')}
            </Button>
          </>
        }
      >
        <p className="text-body text-fg-secondary">{t('agentPanel.stopBody')}</p>
      </Dialog>
    </section>
  );
}
