import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';
import type { WorkflowEdge } from '../../../shared/workflow/graph';
import { boxName, WhoBadges, whoText } from './labels';

/** What a move does, who makes it, what it needs, and where in the app to make it. */
export function ArrowDetails({ edge, t }: { edge: WorkflowEdge; t: TFunction }) {
  const row = (term: string, value: ReactNode) => (
    <div>
      <dt className="text-caption text-fg-muted">{term}</dt>
      <dd className="m-0 text-body text-fg">{value}</dd>
    </div>
  );
  return (
    <>
      <p className="mt-0.5 text-caption text-fg-secondary">
        {boxName(t, edge.from)} → {boxName(t, edge.to)}
      </p>
      <p className="mt-2 text-body text-fg">{t(`workflow.moves.${edge.action}.what`)}</p>
      <dl className="mt-3 mb-0 flex flex-col gap-2 border-t border-border pt-3">
        {row(
          t('workflow.details.who'),
          <span className="flex items-center gap-2">
            <WhoBadges edge={edge} t={t} />
            {whoText(t, edge)}
          </span>,
        )}
        {edge.requires.length > 0 &&
          row(t('workflow.details.needs'), edge.requires.map((r) => t(`workflow.requires.${r}`)).join(', '))}
        {edge.guards.length > 0 &&
          row(t('workflow.details.condition'), edge.guards.map((g) => t(`workflow.conditions.${g}`)).join(', '))}
        {row(
          t(edge.actor === 'human' ? 'workflow.details.where' : 'workflow.details.trigger'),
          t(`workflow.moves.${edge.action}.where`),
        )}
      </dl>
    </>
  );
}
