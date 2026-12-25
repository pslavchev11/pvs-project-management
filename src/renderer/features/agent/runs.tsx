/** How a run reads, on the card and in the drawer: one vocabulary for both. */
import type { TFunction } from 'i18next';
import { FINISHABLE_PROBLEMS, PAUSE_DRAIN, PAUSE_USAGE_LIMIT } from '../../../shared/agents';
import type { AgentRun, Ticket } from '../../../shared/api';
import { Spinner } from '../../components/ui';

export const formatCost = (usd: number, language: string): string =>
  new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' }).format(usd);

/** "6 min", "1 h 12 min"; under a minute in seconds. */
export function formatDuration(t: TFunction, ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return t('agent.duration.seconds', { count: seconds });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('agent.duration.minutes', { count: minutes });
  return t('agent.duration.hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

export const stepName = (t: TFunction, step: string | null): string =>
  step ? t(`agent.steps.${step}`, { defaultValue: step }) : t('agent.steps.working');

/** worca paused it because its server stopped, and picks it up again by itself. */
export const isDrained = (run: AgentRun): boolean => run.state === 'paused' && run.pauseReason === PAUSE_DRAIN;

/** Paused in the middle: Retry goes on where it stopped instead of starting over. */
export const isResumable = (run: AgentRun): boolean => run.state === 'paused' || run.state === 'interrupted';

/** The work is done and safe on its branch; only the PR or the push is missing. */
export const isFinishable = (run: AgentRun): boolean =>
  run.state === 'done' && run.problem !== null && FINISHABLE_PROBLEMS.includes(run.problem);

/** The name of the state, e.g. "Working: planner" or "Queued #2". */
export function runTitle(t: TFunction, run: AgentRun): string {
  if (run.state === 'queued') return t('agent.queued', { position: run.queuePosition ?? '?' });
  if (run.state === 'running') return t('agent.working', { step: stepName(t, run.step) });
  if (isDrained(run)) return t('agent.offline');
  if (run.problem) return t(`agent.problems.${run.problem}`);
  return t(`agent.states.${run.state}`);
}

/** Why it stopped and what helps, in words; null when the title says it all. */
export function runReason(t: TFunction, run: AgentRun, language: string): string | null {
  if (isDrained(run)) return t('agent.pause.drain');
  if (run.state === 'paused') {
    if (run.pauseReason === PAUSE_USAGE_LIMIT) {
      const at = run.limitResetAt
        ? new Date(run.limitResetAt).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })
        : null;
      return at ? t('agent.pause.usage_limit', { time: at }) : t('agent.pause.usage_limitNoTime');
    }
    return run.pauseReason ? t(`agent.pause.${run.pauseReason}`, { defaultValue: run.pauseReason }) : null;
  }
  if (run.state === 'interrupted') return t('agent.pause.interrupted');
  return run.problem ? t(`agent.fix.${run.problem}`) : null;
}

const RED = 'inline-flex items-center gap-1 font-semibold text-danger';

/** The agent's corner of a card: its place in the queue, what it is doing, or that it needs you. */
export function RunSlot({ ticket, run, t, language }: SlotProps) {
  const cost = run && run.costUsd > 0 && (
    <span className="text-fg-muted tabular-nums">{formatCost(run.costUsd, language)}</span>
  );
  if (ticket.route !== 'agent') return null;
  if (ticket.status === 'needs_human') {
    return (
      <>
        {cost}
        <span className={RED}>{t('agent.needsYou')}</span>
      </>
    );
  }
  if (!run) return null;
  if (run.state === 'queued') return <span className="tabular-nums">{runTitle(t, run)}</span>;
  if (run.state === 'starting') {
    return (
      <>
        <Spinner />
        {t('agent.states.starting')}
      </>
    );
  }
  if (ticket.status === 'ready' && run.problem && run.state !== 'done') {
    return (
      <span className={RED} title={runTitle(t, run)}>
        {t('agent.couldNotStart')}
      </span>
    );
  }
  if (ticket.status === 'in_progress') {
    return (
      <>
        {cost}
        {isDrained(run) ? (
          t('agent.offline')
        ) : (
          <>
            <Spinner />
            {stepName(t, run.step)}
          </>
        )}
      </>
    );
  }
  return cost || null;
}

interface SlotProps {
  ticket: Pick<Ticket, 'route' | 'status'>;
  run: AgentRun | undefined;
  t: TFunction;
  language: string;
}
