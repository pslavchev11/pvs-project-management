/**
 * Where the Workflow page draws each box and arrow. Data only: what the arrows are comes from actions.ts through
 * graph.ts, which refuses an arrow without an entry here and an entry here without an arrow. So a rule changed in
 * actions.ts fails test/workflow/graph.test.ts until this file is updated too.
 *
 * Units are canvas pixels at zoom 1.
 */
import type { Route, Status } from './statuses';

export type Side = 'top' | 'right' | 'bottom' | 'left';
export interface XY {
  x: number;
  y: number;
}
export interface Rect extends XY {
  width: number;
  height: number;
}

/** One box per status; Ready and In progress have one per route. */
export const NODE_IDS = [
  'submitted',
  'needs_info',
  'backlog',
  'ready@agent',
  'ready@person',
  'in_progress@agent',
  'in_progress@person',
  'needs_human',
  'in_review',
  'done',
  'rejected',
] as const;
export type NodeId = (typeof NODE_IDS)[number];

/** The box a ticket with this status and route is in. */
export const nodeIdFor = (status: Status, route: Route): NodeId =>
  status === 'ready' || status === 'in_progress' ? `${status}@${route}` : status;

/** Tickets per box, from rows of status, route and how many. */
export function countByNode(rows: Iterable<{ status: Status; route: Route; count: number }>): Record<NodeId, number> {
  const counts = Object.fromEntries(NODE_IDS.map((id) => [id, 0])) as Record<NodeId, number>;
  for (const row of rows) counts[nodeIdFor(row.status, row.route)] += row.count;
  return counts;
}

export interface NodeLayout extends XY {
  id: NodeId;
  status: Status;
  /** Only where the box holds one route's tickets. */
  route?: Route;
}

export interface AreaLayout extends Rect {
  /** "Done by an agent" or "Done by a person". */
  route: Route;
}

export interface EdgeLayout {
  /** The side it leaves from, and how far along that side (from its left or top end). */
  source: readonly [Side, number];
  target: readonly [Side, number];
  /**
   * Where it turns: an x while it runs sideways, a y while it runs up or down, in turn. The last corner before the
   * target is worked out from the target itself.
   */
  bends?: readonly number[];
  /** The centre of the label. */
  label: XY;
  /** The label wraps at this width. */
  labelWidth?: number;
  /** A lighter line, for the lesser of two arrows of one action. */
  faint?: boolean;
}

export interface WorkflowLayout {
  nodes: readonly NodeLayout[];
  areas: readonly AreaLayout[];
  /** Keyed `<action>:<from box>-><to box>`. */
  edges: Readonly<Record<string, EdgeLayout>>;
}

export const NODE_WIDTH = 168;
export const NODE_HEIGHT = 96;
export const LABEL_WIDTH = 144;

// biome-ignore format: a table reads better in rows
export const WORKFLOW_LAYOUT: WorkflowLayout = {
  nodes: [
    { id: 'submitted', status: 'submitted', x: 0, y: 236 },
    { id: 'needs_info', status: 'needs_info', x: 0, y: 32 },
    { id: 'rejected', status: 'rejected', x: 0, y: 476 },
    { id: 'backlog', status: 'backlog', x: 278, y: 236 },
    { id: 'ready@agent', status: 'ready', route: 'agent', x: 622, y: 236 },
    { id: 'in_progress@agent', status: 'in_progress', route: 'agent', x: 930, y: 236 },
    { id: 'needs_human', status: 'needs_human', x: 930, y: 32 },
    { id: 'ready@person', status: 'ready', route: 'person', x: 622, y: 476 },
    { id: 'in_progress@person', status: 'in_progress', route: 'person', x: 930, y: 476 },
    { id: 'in_review', status: 'in_review', x: 1254, y: 236 },
    { id: 'done', status: 'done', x: 1254, y: 476 },
  ],
  areas: [
    { route: 'agent', x: 606, y: -4, width: 508, height: 352 },
    { route: 'person', x: 606, y: 440, width: 508, height: 148 },
  ],
  edges: {
    // Left column
    'approve:submitted->backlog': { source: ['right', 48], target: ['left', 48], label: { x: 220, y: 284 }, labelWidth: 100 },
    'reject:submitted->rejected': { source: ['bottom', 44], target: ['top', 44], label: { x: 44, y: 384 } },
    'reopen:rejected->submitted': { source: ['top', 124], target: ['bottom', 124], label: { x: 124, y: 424 }, labelWidth: 170 },
    'ask_for_info:submitted->needs_info': { source: ['top', 44], target: ['bottom', 44], label: { x: 40, y: 206 }, labelWidth: 150 },
    'answered:needs_info->submitted': { source: ['bottom', 124], target: ['top', 124], label: { x: 128, y: 160 }, labelWidth: 150 },
    'ask_for_info:backlog->needs_info': { source: ['top', 84], target: ['right', 80], label: { x: 362, y: 172 } },
    'ask_for_info:ready@agent->needs_info': { source: ['top', 28], target: ['right', 48], label: { x: 460, y: 80 }, labelWidth: 170 },
    'rework:needs_human->needs_info': { source: ['left', 16], target: ['right', 16], label: { x: 300, y: 48 }, labelWidth: 170 },

    // Backlog and the two Ready boxes
    'mark_ready:backlog->ready@agent': { source: ['right', 24], target: ['left', 24], label: { x: 526, y: 260 }, labelWidth: 150 },
    'back_to_backlog:ready@agent->backlog': { source: ['left', 72], target: ['right', 72], label: { x: 526, y: 308 }, labelWidth: 150 },
    'mark_ready:backlog->ready@person': { source: ['bottom', 116], target: ['left', 24], label: { x: 500, y: 500 }, labelWidth: 170 },
    'back_to_backlog:ready@person->backlog': { source: ['left', 72], target: ['bottom', 52], label: { x: 480, y: 548 }, labelWidth: 190 },

    // Done by an agent
    'agent_starts:ready@agent->in_progress@agent': { source: ['right', 48], target: ['left', 48], label: { x: 860, y: 284 }, labelWidth: 116 },
    'stuck_ask_human:in_progress@agent->needs_human': { source: ['top', 132], target: ['bottom', 132], label: { x: 1054, y: 160 }, labelWidth: 112 },
    'agent_answered:needs_human->in_progress@agent': { source: ['bottom', 36], target: ['top', 36], label: { x: 968, y: 208 }, labelWidth: 180 },
    'retry:needs_human->ready@agent': { source: ['left', 72], target: ['top', 84], label: { x: 706, y: 156 } },
    'pr_opened:in_progress@agent->in_review': { source: ['right', 18], target: ['left', 18], label: { x: 1184, y: 254 }, labelWidth: 116 },

    // Done by a person
    'start_work:ready@person->in_progress@person': { source: ['right', 48], target: ['left', 48], label: { x: 860, y: 524 }, labelWidth: 116 },
    'send_to_review:in_progress@person->in_review': { source: ['right', 48], target: ['left', 86], bends: [1212], label: { x: 1202, y: 452 }, labelWidth: 150 },

    // Review: back for changes through the channel between the two areas, or on to Done
    'request_changes:in_review->ready@agent': { source: ['left', 54], target: ['bottom', 84], bends: [1168, 376], label: { x: 1000, y: 376 }, labelWidth: 190 },
    'request_changes:in_review->ready@person': { source: ['left', 70], target: ['top', 148], bends: [1190, 412], label: { x: 880, y: 412 }, labelWidth: 190, faint: true },
    'merge_pr:in_review->done': { source: ['bottom', 48], target: ['top', 48], label: { x: 1302, y: 356 }, labelWidth: 100 },
    'pr_merged:in_review->done': { source: ['bottom', 124], target: ['top', 124], label: { x: 1378, y: 398 }, labelWidth: 116 },
    'mark_done:in_review->done': { source: ['right', 48], target: ['right', 48], bends: [1476], label: { x: 1476, y: 446 }, labelWidth: 150 },
  },
};

/** A ticket's usual way through, as arrows. The caption of a step is `workflow.walkthrough.<route>.<action>`. */
export const WALKTHROUGHS: Readonly<Record<Route, readonly string[]>> = {
  agent: [
    'approve:submitted->backlog',
    'mark_ready:backlog->ready@agent',
    'agent_starts:ready@agent->in_progress@agent',
    'pr_opened:in_progress@agent->in_review',
    'merge_pr:in_review->done',
  ],
  person: [
    'approve:submitted->backlog',
    'mark_ready:backlog->ready@person',
    'start_work:ready@person->in_progress@person',
    'send_to_review:in_progress@person->in_review',
    'mark_done:in_review->done',
  ],
};
