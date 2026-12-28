import type { WorkflowEdge } from '../../../shared/workflow/graph';
import type { NodeId } from '../../../shared/workflow/layout';
import { type Lens, lensShows } from './RoleLens';

/** `current`: the step a walkthrough is at. `dim`: not part of what is being shown. */
export type Level = 'normal' | 'dim' | 'current';

export interface Emphasis {
  edge(edge: WorkflowEdge): Level;
  node(id: NodeId): Level;
}

/** While following a ticket, only its route counts; otherwise the role does, and no box is dimmed. */
export function emphasisFor(lens: Lens, walk: { steps: readonly WorkflowEdge[]; at: number } | null): Emphasis {
  if (!walk) return { edge: (e) => (lensShows(lens, e) ? 'normal' : 'dim'), node: () => 'normal' };
  const current = walk.steps[walk.at];
  const boxes = new Set(walk.steps.flatMap((s) => [s.from, s.to]));
  return {
    edge: (e) => (e.id === current?.id ? 'current' : walk.steps.some((s) => s.id === e.id) ? 'normal' : 'dim'),
    node: (id) => (id === current?.to ? 'current' : boxes.has(id) ? 'normal' : 'dim'),
  };
}
