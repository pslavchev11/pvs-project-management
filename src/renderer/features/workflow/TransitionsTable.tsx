import { useTranslation } from 'react-i18next';
import type { WorkflowGraph } from '../../../shared/workflow/graph';
import { boxName, moveName, needsTexts, WhoBadges, whoText } from './labels';

/** The same moves as the diagram, as a table: for screen readers and small windows. */
export function TransitionsTable({ graph }: { graph: WorkflowGraph }) {
  const { t } = useTranslation();
  const columns = ['from', 'move', 'to', 'who', 'condition'] as const;
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
      <table className="w-full border-collapse" data-testid="transitions">
        <caption className="sr-only">{t('workflow.title')}</caption>
        <thead className="sticky top-0 bg-bg-page">
          <tr className="border-b border-border">
            {columns.map((c) => (
              <th key={c} scope="col" className="py-2 pr-4 text-left text-caption font-semibold text-fg-muted">
                {t(`workflow.table.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {graph.edges.map((edge) => (
            <tr key={edge.id} data-edge={edge.id} className="border-b border-border align-middle text-body">
              <td className="py-2 pr-4 text-fg-secondary">{boxName(t, edge.from)}</td>
              <th scope="row" className="py-2 pr-4 text-left text-label text-fg">
                {moveName(t, edge)}
              </th>
              <td className="py-2 pr-4 text-fg-secondary">{boxName(t, edge.to)}</td>
              <td className="py-2 pr-4 text-fg-secondary">
                <span className="inline-flex items-center gap-2">
                  <WhoBadges edge={edge} t={t} />
                  {whoText(t, edge)}
                </span>
              </td>
              <td className="py-2 text-fg-secondary">{needsTexts(t, edge).join('. ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
