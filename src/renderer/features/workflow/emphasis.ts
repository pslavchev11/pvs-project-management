import type { WorkflowEdge } from '../../../shared/workflow/graph';
import type { NodeId } from '../../../shared/workflow/layout';

/** `current`: the step a walkthrough is at. `dim`: not part of what is being shown. */
export type Level = 'normal' | 'dim' | 'current';

export interface Emphasis {
  edge(edge: WorkflowEdge): Level;
  node(id: NodeId): Level;
}

export const NO_EMPHASIS: Emphasis = { edge: () => 'normal', node: () => 'normal' };
