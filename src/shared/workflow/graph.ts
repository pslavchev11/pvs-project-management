/**
 * The Workflow page's diagram, generated from the engine's action table, so it can neither show a move the app would
 * refuse nor miss one it allows. Pure: layout.ts only says where things go.
 */
import { ACTIONS, type ActionDef, type ActionId, type GuardId, type Requirement, routesFor } from './actions';
import {
  type AreaLayout,
  type EdgeLayout,
  LABEL_WIDTH,
  NODE_HEIGHT,
  NODE_WIDTH,
  type NodeId,
  type NodeLayout,
  nodeIdFor,
  type Rect,
  type Side,
  WORKFLOW_LAYOUT,
  type WorkflowLayout,
  type XY,
} from './layout';
import type { ActorKind, Role, Route } from './statuses';

export interface WorkflowNode extends NodeLayout, Rect {}

export interface WorkflowEdge {
  /** `<action>:<from box>-><to box>` */
  id: string;
  action: ActionId;
  from: NodeId;
  to: NodeId;
  /** Who applies it. */
  actor: ActorKind;
  /** The roles that may take it; empty unless `actor` is human. */
  roles: readonly Role[];
  /** The routes of the tickets that can take this arrow. */
  routes: readonly Route[];
  requires: readonly Requirement[];
  /** The checks that can hold it back on these routes. */
  guards: readonly GuardId[];
  /** Corners of the line, from the edge of one box to the edge of the other. */
  points: readonly XY[];
  label: XY & { width: number };
  faint: boolean;
}

export interface WorkflowGraph {
  nodes: readonly WorkflowNode[];
  edges: readonly WorkflowEdge[];
  groups: readonly AreaLayout[];
}

const anchor = (box: Rect, [side, at]: readonly [Side, number]): XY => {
  switch (side) {
    case 'top':
      return { x: box.x + at, y: box.y };
    case 'bottom':
      return { x: box.x + at, y: box.y + box.height };
    case 'left':
      return { x: box.x, y: box.y + at };
    case 'right':
      return { x: box.x + box.width, y: box.y + at };
  }
};

function route(from: Rect, to: Rect, place: EdgeLayout): XY[] {
  const start = anchor(from, place.source);
  const end = anchor(to, place.target);
  const points = [start];
  let at = start;
  let sideways = place.source[0] === 'left' || place.source[0] === 'right';
  for (const bend of place.bends ?? []) {
    at = sideways ? { x: bend, y: at.y } : { x: at.x, y: bend };
    points.push(at);
    sideways = !sideways;
  }
  const corner = sideways ? { x: end.x, y: at.y } : { x: at.x, y: end.y };
  if (corner.x !== end.x || corner.y !== end.y) points.push(corner);
  points.push(end);
  return points;
}

/** agentRouteReady lets every person-route ticket pass, so it is no condition on an arrow only they take. */
const guardsOn = (action: ActionDef, routes: readonly Route[]): GuardId[] =>
  action.guards.filter((g) => g !== 'agentRouteReady' || routes.includes('agent'));

/**
 * One arrow per action, `from` status and box it can reach. Throws when an arrow has no place in the layout, or the
 * layout places an arrow the table does not have: never guess a position for an unknown move.
 */
export function buildWorkflowGraph(
  actions: readonly ActionDef[] = ACTIONS,
  layout: WorkflowLayout = WORKFLOW_LAYOUT,
): WorkflowGraph {
  const nodes = layout.nodes.map((n): WorkflowNode => ({ ...n, width: NODE_WIDTH, height: NODE_HEIGHT }));
  const boxes = new Map(nodes.map((n) => [n.id, n]));
  const boxOf = (id: NodeId): WorkflowNode => {
    const box = boxes.get(id);
    if (!box) throw new Error(`no layout for box ${id}`);
    return box;
  };

  const edges = new Map<string, WorkflowEdge>();
  for (const action of actions) {
    const actor = action.actorKinds[0];
    if (!actor || action.actorKinds.length > 1) throw new Error(`${action.id} needs exactly one kind of actor`);
    for (const status of action.from) {
      const routes = routesFor(action, status);
      for (const r of routes) {
        const from = nodeIdFor(status, r);
        const to = nodeIdFor(action.to, r);
        const id = `${action.id}:${from}->${to}`;
        if (edges.has(id)) continue;
        const place = Object.hasOwn(layout.edges, id) ? layout.edges[id] : undefined;
        if (!place) throw new Error(`no layout for ${id}`);
        const taking = routes.filter((x) => nodeIdFor(status, x) === from && nodeIdFor(action.to, x) === to);
        edges.set(id, {
          id,
          action: action.id,
          from,
          to,
          actor,
          roles: action.roles,
          routes: taking,
          requires: action.requires,
          guards: guardsOn(action, taking),
          points: route(boxOf(from), boxOf(to), place),
          label: { ...place.label, width: place.labelWidth ?? LABEL_WIDTH },
          faint: place.faint ?? false,
        });
      }
    }
  }

  const stale = Object.keys(layout.edges).filter((id) => !edges.has(id));
  if (stale.length > 0) throw new Error(`layout for arrows that do not exist: ${stale.join(', ')}`);
  return { nodes, edges: [...edges.values()], groups: layout.areas };
}
