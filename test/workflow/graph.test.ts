/** Keeps the Workflow page honest: the diagram is the engine's action table, no more and no less. */
import { describe, expect, it } from 'vitest';
import { ACTIONS, type ActionDef } from '../../src/shared/workflow/actions';
import { buildWorkflowGraph, type WorkflowEdge } from '../../src/shared/workflow/graph';
import { NODE_IDS, nodeIdFor, WALKTHROUGHS, WORKFLOW_LAYOUT, type XY } from '../../src/shared/workflow/layout';
import { ROUTES, statusesForRoute } from '../../src/shared/workflow/statuses';

const graph = buildWorkflowGraph();
const badge = (e: WorkflowEdge) => (e.actor === 'human' ? e.roles.join(' ') : e.actor);
const legs = (points: readonly XY[]) => points.slice(1).map((b, i) => [points[i] as XY, b] as const);

describe('the workflow graph', () => {
  it('has a box for every status a ticket can be in, on either route', () => {
    expect(graph.nodes.map((n) => n.id).sort()).toEqual([...NODE_IDS].sort());
    const reachable = new Set(ROUTES.flatMap((r) => statusesForRoute(r).map((s) => nodeIdFor(s, r))));
    expect([...reachable].sort()).toEqual([...NODE_IDS].sort());
    for (const n of graph.nodes) expect(nodeIdFor(n.status, n.route ?? 'agent')).toBe(n.id);
    expect(graph.groups.map((g) => g.route)).toEqual(['agent', 'person']);
  });

  it('draws every action, and exactly the arrows of the plan', () => {
    expect(new Set(graph.edges.map((e) => e.action))).toEqual(new Set(ACTIONS.map((a) => a.id)));
    expect(graph.edges.map((e) => `${e.action}: ${e.from} → ${e.to} · ${badge(e)}`)).toMatchInlineSnapshot(`
      [
        "approve: submitted → backlog · A",
        "reject: submitted → rejected · A",
        "reopen: rejected → submitted · A",
        "ask_for_info: submitted → needs_info · A",
        "ask_for_info: backlog → needs_info · A",
        "ask_for_info: ready@agent → needs_info · A",
        "answered: needs_info → submitted · R A",
        "mark_ready: backlog → ready@agent · A",
        "mark_ready: backlog → ready@person · A",
        "back_to_backlog: ready@agent → backlog · A",
        "back_to_backlog: ready@person → backlog · A",
        "agent_starts: ready@agent → in_progress@agent · agent",
        "stuck_ask_human: in_progress@agent → needs_human · agent",
        "agent_answered: needs_human → in_progress@agent · A",
        "retry: needs_human → ready@agent · A",
        "rework: needs_human → needs_info · A",
        "pr_opened: in_progress@agent → in_review · agent",
        "start_work: ready@person → in_progress@person · A O",
        "send_to_review: in_progress@person → in_review · A O",
        "merge_pr: in_review → done · A",
        "pr_merged: in_review → done · system",
        "request_changes: in_review → ready@agent · A",
        "request_changes: in_review → ready@person · A",
        "mark_done: in_review → done · A O",
      ]
    `);
  });

  it('keeps a condition only on the arrows it applies to', () => {
    const guards = Object.fromEntries(graph.edges.filter((e) => e.guards.length > 0).map((e) => [e.id, e.guards]));
    expect(guards).toEqual({
      'mark_ready:backlog->ready@agent': ['agentRouteReady'],
      'agent_starts:ready@agent->in_progress@agent': ['agentRouteReady'],
      'agent_answered:needs_human->in_progress@agent': ['agentAtWork'],
      'merge_pr:in_review->done': ['hasOpenPr'],
      'pr_merged:in_review->done': ['hasPr'],
      'mark_done:in_review->done': ['noOpenPr'],
    });
  });

  it('refuses an action without a layout, a missing layout and a stale layout', () => {
    const fake = { ...(ACTIONS[0] as ActionDef), id: 'teleport', to: 'done' } as unknown as ActionDef;
    expect(() => buildWorkflowGraph([...ACTIONS, fake])).toThrow('no layout for teleport:submitted->done');

    const { 'approve:submitted->backlog': _gone, ...rest } = WORKFLOW_LAYOUT.edges;
    expect(() => buildWorkflowGraph(ACTIONS, { ...WORKFLOW_LAYOUT, edges: rest })).toThrow(
      'no layout for approve:submitted->backlog',
    );
    expect(() => buildWorkflowGraph(ACTIONS.filter((a) => a.id !== 'reject'))).toThrow(
      'layout for arrows that do not exist: reject:submitted->rejected',
    );
  });
});

describe('the walkthroughs', () => {
  it.each(ROUTES)('%s: every step is a real arrow, and each starts where the last one ended', (route) => {
    const steps = WALKTHROUGHS[route].map((id) => graph.edges.find((e) => e.id === id));
    expect(steps).not.toContain(undefined);
    expect(steps[0]?.from).toBe('submitted');
    expect(steps.at(-1)?.to).toBe('done');
    steps.forEach((step, i) => {
      expect(step?.routes).toContain(route);
      if (i > 0) expect(step?.from).toBe(steps[i - 1]?.to);
    });
  });
});

describe('the drawing', () => {
  it('runs every line straight or square, and never through a box', () => {
    for (const e of graph.edges) {
      for (const [a, b] of legs(e.points)) {
        expect(a.x === b.x || a.y === b.y, `${e.id} is slanted`).toBe(true);
        expect(a.x !== b.x || a.y !== b.y, `${e.id} has an empty leg`).toBe(true);
        for (const n of graph.nodes) {
          const inside =
            Math.max(a.x, b.x) > n.x &&
            Math.min(a.x, b.x) < n.x + n.width &&
            Math.max(a.y, b.y) > n.y &&
            Math.min(a.y, b.y) < n.y + n.height;
          expect(inside, `${e.id} runs through ${n.id}`).toBe(false);
        }
      }
    }
  });

  it('gives every arrow its own ends, and no two labels the same place', () => {
    const ends = graph.edges.flatMap((e) => [e.points[0], e.points.at(-1)]).map((p) => `${p?.x},${p?.y}`);
    expect(new Set(ends).size).toBe(ends.length);
    const labels = graph.edges.map((e) => `${e.label.x},${e.label.y}`);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('puts every label on its own line', () => {
    for (const e of graph.edges) {
      const near = legs(e.points).some(
        ([a, b]) =>
          e.label.x >= Math.min(a.x, b.x) - 12 &&
          e.label.x <= Math.max(a.x, b.x) + 12 &&
          e.label.y >= Math.min(a.y, b.y) - 12 &&
          e.label.y <= Math.max(a.y, b.y) + 12,
      );
      expect(near, `${e.id}: the label is off its line`).toBe(true);
    }
  });
});
