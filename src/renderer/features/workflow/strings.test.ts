/** The page's keys are built from the engine's ids, so the literal-key check in i18n.test.ts cannot see them. */
import { describe, expect, it } from 'vitest';
import { ACTIONS, GUARD_IDS, REQUIREMENTS } from '../../../shared/workflow/actions';
import { buildWorkflowGraph } from '../../../shared/workflow/graph';
import { NODE_IDS, WALKTHROUGHS } from '../../../shared/workflow/layout';
import { ROUTES } from '../../../shared/workflow/statuses';
import bg from '../../i18n/bg.json';
import en from '../../i18n/en.json';

describe.each([
  ['en', en.workflow],
  ['bg', bg.workflow],
])('workflow strings in %s', (_language, strings) => {
  it('gives every role its own letter', () => {
    const letters = Object.values(strings.role.short);
    expect(letters).toHaveLength(3);
    expect(new Set(letters).size).toBe(3);
  });

  it('names every box, move, condition and walkthrough step, and nothing that is gone', () => {
    expect(Object.keys(strings.boxes).sort()).toEqual([...NODE_IDS].sort());
    expect(Object.keys(strings.moves).sort()).toEqual(ACTIONS.map((a) => a.id).sort());
    expect(Object.keys(strings.conditions).sort()).toEqual([...GUARD_IDS].sort());
    expect(Object.keys(strings.requires).sort()).toEqual([...REQUIREMENTS].sort());
    const graph = buildWorkflowGraph();
    for (const route of ROUTES) {
      const actions = WALKTHROUGHS[route].map((id) => graph.edges.find((e) => e.id === id)?.action);
      expect(Object.keys(strings.walkthrough[route])).toEqual(actions);
    }
  });
});
