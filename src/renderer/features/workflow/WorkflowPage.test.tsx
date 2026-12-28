import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildWorkflowGraph } from '../../../shared/workflow/graph';
import { createMockApi } from '../../api/mock';
import { MOCK_SPACE_ID } from '../../api/mock-tickets';
import { App } from '../../app/App';
import { initI18n } from '../../i18n';
import { roundedPath } from './ActionEdge';
import { STEP_MS } from './RouteWalkthrough';
import { fitTo, graphBounds } from './WorkflowCanvas';

const GRAPH = buildWorkflowGraph();
const originalMatchMedia = window.matchMedia;

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => {
  window.location.hash = '#/workflow';
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.matchMedia = originalMatchMedia;
  window.location.hash = '';
});

const box = (id: string) => document.querySelector(`[data-box="${id}"]`) as HTMLElement;
const arrow = (id: string) => document.querySelector(`.react-flow [data-edge="${id}"]`) as HTMLElement;
const count = (id: string) => within(box(id)).getByTestId('box-count').textContent;
const click = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el);
  });
};
/** Ids of the arrows that are not dimmed. */
const shown = () =>
  [...document.querySelectorAll<HTMLElement>('.react-flow [data-edge]')]
    .filter((e) => e.dataset.level !== 'dim')
    .map((e) => e.dataset.edge);
const caption = () => screen.getByTestId('walkthrough-caption').textContent;

async function open(api = createMockApi()) {
  render(<App api={api} mock />);
  await waitFor(() => expect(count('submitted')).toBe('1'));
  return api;
}

describe('the diagram', () => {
  it('shows 11 boxes with their counts, 2 areas and every arrow', async () => {
    await open();
    expect(document.querySelectorAll('[data-box]')).toHaveLength(11);
    expect([...document.querySelectorAll('[data-area]')].map((a) => a.textContent)).toEqual([
      'Done by an agent',
      'Done by a person',
    ]);
    expect(shown().sort()).toEqual(GRAPH.edges.map((e) => e.id).sort());
    expect(Object.fromEntries(GRAPH.nodes.map((n) => [n.id, count(n.id)]))).toMatchObject({
      backlog: '2',
      'ready@agent': '1',
      'ready@person': '0',
      'in_progress@agent': '0',
      'in_progress@person': '1',
      in_review: '1',
      done: '0',
    });
  });

  it('counts again when a ticket changes, once for several changes, and per space', async () => {
    const api = await open();
    const invoke = vi.spyOn(api, 'invoke');
    const other = await api.invoke('spaces.create', { key: 'OTH', name: 'Other' });
    if (!other.ok) throw new Error(other.error.message);
    const add = (spaceId: string) =>
      api.invoke('tickets.create', { spaceId, title: 'New', type: 'chore', route: 'person' });
    await act(async () => {
      await add(MOCK_SPACE_ID);
      await add(MOCK_SPACE_ID);
      await add(other.value.id);
    });
    await waitFor(() => expect(count('submitted')).toBe('3'));
    expect(invoke.mock.calls.filter(([channel]) => channel === 'tickets.counts')).toHaveLength(1);
  });

  it('shows the counts of the space that is stored as the current one', async () => {
    const api = createMockApi();
    const other = await api.invoke('spaces.create', { key: 'OTH', name: 'Other' });
    if (!other.ok) throw new Error(other.error.message);
    await api.invoke('settings.set', { key: 'ui.space', value: other.value.id });
    render(<App api={api} mock />);
    await waitFor(() => expect(count('submitted')).toBe('0'));
    expect(count('backlog')).toBe('0');
  });

  it('opens the tickets of a box', async () => {
    await open();
    await click(box('in_progress@person'));
    expect(window.location.hash).toBe('#/tickets/all?status=in_progress&route=person');
    const table = await screen.findByTestId('ticket-table');
    expect(within(table).getByRole('button', { name: 'Translate checkout to Bulgarian' })).toBeTruthy();
    expect(within(table).getAllByRole('row')).toHaveLength(2);
  });

  it('explains an arrow: who, the condition and where to do it', async () => {
    await open();
    await click(arrow('merge_pr:in_review->done'));
    const details = await screen.findByRole('dialog', { name: 'Merge' });
    expect(details.textContent).toContain('In review → Done');
    expect(details.textContent).toContain('Approver');
    expect(details.textContent).toContain('a pull request is open');
    expect(details.textContent).toContain('Pull request panel');

    await userEvent.click(arrow('pr_opened:in_progress@agent->in_review'));
    const agent = await screen.findByRole('dialog', { name: 'Pull request opened' });
    expect(agent.textContent).toContain('What triggers it');
  });
});

describe('Show me what I do as', () => {
  const human = (role?: 'R' | 'A') =>
    GRAPH.edges
      .filter((e) => e.actor !== 'human' || !role || e.roles.includes(role))
      .map((e) => e.id)
      .sort();

  it('dims the moves of other roles, never those of the agent or GitHub, and remembers the choice', async () => {
    const api = await open();
    await click(screen.getByRole('radio', { name: 'Requester' }));
    expect(shown().sort()).toEqual(human('R'));
    expect(shown().filter((id) => GRAPH.edges.find((e) => e.id === id)?.actor === 'human')).toEqual([
      'answered:needs_info->submitted',
    ]);
    await click(screen.getByRole('radio', { name: 'Approver' }));
    expect(shown().sort()).toEqual(human('A'));

    cleanup();
    await open(api);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Approver' }).getAttribute('data-state')).toBe('on'));
    await click(screen.getByRole('radio', { name: 'Admin' }));
    expect(shown()).toHaveLength(GRAPH.edges.length);
  });
});

describe('Follow a ticket', () => {
  it('goes through the agent route with Next and Back, and Escape ends it', async () => {
    await open();
    await click(screen.getByRole('button', { name: 'Agent route' }));
    expect(shown()).toHaveLength(5);
    expect(box('needs_human').dataset.level).toBe('dim');
    const at = () => document.querySelector<HTMLElement>('[data-box][data-level="current"]')?.dataset.box;
    const visited = [at()];
    for (let i = 0; i < 4; i++) {
      await click(screen.getByRole('button', { name: 'Next' }));
      visited.push(at());
    }
    expect(visited).toEqual(['backlog', 'ready@agent', 'in_progress@agent', 'in_review', 'done']);
    expect(caption()).toContain('Step 5 of 5');
    expect(screen.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled')).toBe('true');
    await click(screen.getByRole('button', { name: 'Back' }));
    expect(caption()).toContain('The agent opens a pull request.');

    act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }));
    expect(screen.queryByTestId('walkthrough-caption')).toBeNull();
    expect(shown()).toHaveLength(GRAPH.edges.length);
  });

  it('plays by itself, a step at a time, and stops at the end', async () => {
    await open();
    vi.useFakeTimers();
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Person route' })));
    expect(caption()).toContain('Step 1 of 5');
    for (let i = 2; i <= 5; i++) {
      act(() => void vi.advanceTimersByTime(STEP_MS));
      expect(caption()).toContain(`Step ${i} of 5`);
    }
    act(() => void vi.advanceTimersByTime(STEP_MS * 3));
    expect(caption()).toContain('Step 5 of 5');
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Play' })));
    expect(caption()).toContain('Step 1 of 5');
  });

  it('with reduced motion nothing plays or moves by itself', async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('reduced-motion'),
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    await open();
    vi.useFakeTimers();
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Agent route' })));
    act(() => void vi.advanceTimersByTime(STEP_MS * 3));
    expect(caption()).toContain('Step 1 of 5');
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(screen.queryByTestId('dot')).toBeNull();
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Next' })));
    expect(caption()).toContain('Step 2 of 5');
  });
});

describe('List view', () => {
  it('has the same moves as the diagram, and is kept in the URL', async () => {
    await open();
    await click(screen.getByRole('radio', { name: 'List' }));
    expect(window.location.hash).toBe('#/workflow?view=list');
    const rows = [...screen.getByTestId('transitions').querySelectorAll<HTMLElement>('tbody tr')];
    expect(rows.map((r) => r.dataset.edge)).toEqual(GRAPH.edges.map((e) => e.id));
    const done = rows.find((r) => r.dataset.edge === 'mark_done:in_review->done');
    expect(done?.textContent).toContain('Only when no pull request is open');
  });

  it('comes first in a narrow window', async () => {
    const width = window.innerWidth;
    window.innerWidth = 880;
    try {
      render(<App api={createMockApi()} mock />);
      expect(await screen.findByTestId('transitions')).toBeTruthy();
    } finally {
      window.innerWidth = width;
    }
  });
});

describe('the geometry', () => {
  it('rounds the corners of a line, and leaves a straight one alone', () => {
    expect(
      roundedPath([
        { x: 0, y: 0 },
        { x: 50, y: 0 },
      ]),
    ).toBe('M 0 0 L 50 0');
    expect(
      roundedPath([
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 40 },
      ]),
    ).toBe('M 0 0 L 42 0 Q 50 0 50 8 L 50 40');
  });

  it('fits everything drawn into the canvas, never below a readable size', () => {
    const bounds = graphBounds(GRAPH);
    const fit = fitTo(bounds, 1280, 560);
    expect(bounds.x * fit.zoom + fit.x).toBeGreaterThanOrEqual(0);
    expect((bounds.x + bounds.width) * fit.zoom + fit.x).toBeLessThanOrEqual(1280);
    expect(fitTo(bounds, 400, 300)).toMatchObject({ zoom: 0.5 });
  });
});
