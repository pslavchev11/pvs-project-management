import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkflowEdge } from '../../../shared/workflow/graph';
import type { Role } from '../../../shared/workflow/statuses';
import { useApi } from '../../app/preferences';
import { Segmented } from '../../components/ui';

export const LENSES = ['requester', 'approver', 'admin'] as const;
export type Lens = (typeof LENSES)[number];
export const SETTING_LENS = 'workflow.lens';
/** The local user holds every role (PLANS.md, assumption 1). */
export const DEFAULT_LENS: Lens = 'admin';

const ROLE: Record<Lens, Role | null> = { requester: 'R', approver: 'A', admin: null };
const isLens = (v: unknown): v is Lens => (LENSES as readonly unknown[]).includes(v);

/** Moves of the agent and of GitHub always stay: they show what happens without you. */
export const lensShows = (lens: Lens, edge: WorkflowEdge): boolean => {
  const role = ROLE[lens];
  return edge.actor !== 'human' || role === null || edge.roles.includes(role);
};

/** The chosen role, stored in settings. */
export function useLens(): [Lens, (lens: Lens) => void] {
  const api = useApi();
  const [lens, setLens] = useState<Lens>(DEFAULT_LENS);
  // Once chosen here, a stored value that loads late does not overwrite it.
  const chosen = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void api.invoke('settings.get', { key: SETTING_LENS }).then((r) => {
      if (!cancelled && !chosen.current && r.ok && isLens(r.value.value)) setLens(r.value.value);
    });
    return () => {
      cancelled = true;
    };
  }, [api]);
  const choose = useCallback(
    (next: Lens) => {
      chosen.current = true;
      setLens(next);
      void api.invoke('settings.set', { key: SETTING_LENS, value: next });
    },
    [api],
  );
  return [lens, choose];
}

/** "Show me what I do as": keeps the moves of one role and dims those of the others. */
export function RoleLens({ value, onChange }: { value: Lens; onChange(lens: Lens): void }) {
  const { t } = useTranslation();
  const label = t('workflow.lens.label');
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span aria-hidden="true" className="text-label text-fg-secondary">
        {label}
      </span>
      <Segmented<Lens>
        label={label}
        value={value}
        onValueChange={onChange}
        options={LENSES.map((l) => ({ value: l, label: t(`workflow.lens.${l}`) }))}
      />
    </div>
  );
}
