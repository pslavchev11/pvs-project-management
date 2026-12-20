import { useTranslation } from 'react-i18next';
import type { Ticket } from '../../../shared/api';
import { AgentIcon } from '../../components/ui';

/**
 * Where the agent's run shows: stage, questions, progress and cost. A placeholder until PLAN-worca-bridge (plan 7)
 * fills it; agent-route actions elsewhere answer "Agent not connected yet" meanwhile.
 */
export function AgentPanel({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  return (
    <section
      aria-labelledby={`agent-${ticket.id}`}
      data-testid="agent-panel"
      className="rounded-lg border border-dashed border-group-agent-border bg-group-agent-bg p-3"
    >
      <h3 id={`agent-${ticket.id}`} className="flex items-center gap-2 text-label font-semibold text-fg">
        <AgentIcon size="sm" className="text-fg-secondary" />
        {t('agentPanel.title')}
      </h3>
      <p className="mt-1 text-body text-fg-secondary">{t('agentPanel.notConnected')}</p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-caption">
        <dt className="text-fg-muted">{t('agentPanel.askFirst')}</dt>
        <dd className="text-fg-secondary">{t(ticket.agentAskQuestions ? 'agentPanel.yes' : 'agentPanel.no')}</dd>
        <dt className="text-fg-muted">{t('agentPanel.prMode')}</dt>
        <dd className="text-fg-secondary">{t(`newTicket.prModes.${ticket.agentPrMode}`)}</dd>
      </dl>
    </section>
  );
}
