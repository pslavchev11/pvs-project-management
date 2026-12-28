/** The workflow as a live diagram: every step with its tickets, and every move with who makes it. */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildWorkflowGraph } from '../../../shared/workflow/graph';
import { updateHashQuery, useHashQuery } from '../../app/router';
import { Segmented } from '../../components/ui';
import { useSpace } from '../../data/space';
import { emphasisFor } from './emphasis';
import { Legend } from './Legend';
import { RoleLens, useLens } from './RoleLens';
import { RoutePicker, useWalkthrough, WalkthroughBar } from './RouteWalkthrough';
import { TransitionsTable } from './TransitionsTable';
import { useWorkflowCounts } from './useWorkflowCounts';
import { WorkflowCanvas } from './WorkflowCanvas';

const GRAPH = buildWorkflowGraph();
/** In a narrower window the diagram is too small to take in, so the list comes first. */
const NARROW = 900;

type View = 'diagram' | 'list';

export function WorkflowPage() {
  const { t } = useTranslation();
  const { space, error } = useSpace();
  const counts = useWorkflowCounts(space?.id ?? null);
  const param = new URLSearchParams(useHashQuery()).get('view');
  const [defaultView] = useState<View>(() => (window.innerWidth < NARROW ? 'list' : 'diagram'));
  const view: View = param === 'list' || param === 'diagram' ? param : defaultView;
  const [lens, setLens] = useLens();
  const [walk, follow] = useWalkthrough(GRAPH);
  const emphasis = useMemo(() => emphasisFor(lens, walk), [lens, walk]);
  const problem = error ?? counts.error?.message ?? null;

  return (
    <section className="flex h-full min-h-0 flex-col" aria-labelledby="workflow-title">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3 pb-3">
        <div className="min-w-0 flex-1">
          <h1 id="workflow-title" className="text-title text-fg">
            {t('workflow.title')}
          </h1>
          <p className="text-body text-fg-secondary">{t('workflow.intro')}</p>
        </div>
        <Segmented<View>
          label={t('workflow.view.label')}
          value={view}
          onValueChange={(next) => {
            follow(null);
            updateHashQuery((q) => q.set('view', next));
          }}
          options={(['diagram', 'list'] as const).map((v) => ({ value: v, label: t(`workflow.view.${v}`) }))}
        />
      </div>
      {view === 'diagram' && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-border px-4 pb-3">
          <RoleLens value={lens} onChange={setLens} />
          <RoutePicker route={walk?.route ?? null} onChange={follow} />
        </div>
      )}
      {problem && (
        <p role="alert" className="px-4 py-2 text-body text-danger">
          {t('workflow.countsFailed', { message: problem })}
        </p>
      )}
      {view === 'list' ? (
        <TransitionsTable graph={GRAPH} />
      ) : (
        <WorkflowCanvas
          graph={GRAPH}
          counts={counts.data ?? null}
          emphasis={emphasis}
          motion={walk?.motion ?? false}
          footer={walk ? <WalkthroughBar walk={walk} /> : <Legend />}
        />
      )}
    </section>
  );
}
