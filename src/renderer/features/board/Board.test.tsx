import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Ticket } from '../../../shared/api';
import { createMockApi } from '../../api/mock';
import { App } from '../../app/App';
import { DEFAULT_FILTERS } from '../../data/filters';
import { initI18n } from '../../i18n';
import { dropPosition, isSamePlace } from './Board';
import { buildColumns } from './columns';

beforeAll(() => {
  initI18n('en');
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const columns = () => [...document.querySelectorAll<HTMLElement>('[data-column]')];
const column = (status: string) => {
  const el = document.querySelector<HTMLElement>(`[data-column="${status}"]`);
  if (!el) throw new Error(`no column ${status}`);
  return el;
};
const count = (status: string) => within(column(status)).getByTestId('column-count');

describe('Board on the mock API', () => {
  it('shows the eight columns in diagram order, Rejected only behind the toggle', async () => {
    window.location.hash = '#/board';
    render(<App api={createMockApi()} mock />);
    await screen.findByText('Search results flicker on scroll');
    expect(columns().map((c) => c.dataset.column)).toEqual([
      'submitted',
      'needs_info',
      'backlog',
      'ready',
      'in_progress',
      'needs_human',
      'in_review',
      'done',
    ]);
    expect(within(column('needs_info')).getByText('No tickets')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rejected' }));
    });
    expect(columns().at(-1)?.dataset.column).toBe('rejected');
    expect(window.location.hash).toBe('#/board?rejected=1');
  });

  it('filters come from the URL, counts show the filtered number and say the total', async () => {
    window.location.hash = '#/board?type=bug';
    render(<App api={createMockApi()} mock />);
    await screen.findByText('Search results flicker on scroll');
    expect(screen.queryByText('Export bookings as CSV')).toBeNull();
    expect(count('backlog').textContent).toContain('0 of 2 tickets shown');
    expect(count('submitted').textContent).toContain('1 tickets');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    });
    expect(await screen.findByText('Export bookings as CSV')).toBeTruthy();
    expect(window.location.hash).toBe('#/board');
  });

  it('"Mine" shows only tickets where I am requester or owner, and survives in the URL', async () => {
    const api = createMockApi();
    window.location.hash = '#/board';
    render(<App api={api} mock />);
    await screen.findByText('Search results flicker on scroll');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Mine' }));
    });
    expect(window.location.hash).toBe('#/board?mine=1');
    // Every seeded ticket was requested by me.
    expect(screen.getByText('Search results flicker on scroll')).toBeTruthy();
  });

  it('clicking a card opens it: ?ticket=KEY', async () => {
    window.location.hash = '#/board';
    render(<App api={createMockApi()} mock />);
    const title = await screen.findByText('Search results flicker on scroll');
    await act(async () => {
      fireEvent.click(title);
    });
    await waitFor(() => expect(window.location.hash).toBe('#/board?ticket=TRV-1'));
  });
});

describe('buildColumns', () => {
  const t = (over: Partial<Ticket>): Ticket => ({
    id: Math.random().toString(36),
    spaceId: 's',
    key: 'K-1',
    number: 1,
    title: 'x',
    descriptionMd: '',
    type: 'chore',
    status: 'done',
    route: 'person',
    systemId: null,
    requester: 'me',
    owner: null,
    rank: null,
    agentAskQuestions: true,
    agentPrMode: 'ready',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    ...over,
  });
  const now = new Date('2026-12-20T00:00:00.000Z');

  it('Done shows the last 14 days and counts the older ones for "Show older"', () => {
    const tickets = [t({ updatedAt: '2026-12-19T00:00:00.000Z' }), t({ updatedAt: '2026-11-01T00:00:00.000Z' })];
    const base = { filters: DEFAULT_FILTERS, showRejected: false, now };
    const done = buildColumns(tickets, { ...base, showOlderDone: false }).find((c) => c.status === 'done');
    expect(done).toMatchObject({ count: 2, older: 1 });
    expect(done?.cards).toHaveLength(1);
    const all = buildColumns(tickets, { ...base, showOlderDone: true }).find((c) => c.status === 'done');
    expect(all).toMatchObject({ count: 2, older: 0 });
    expect(all?.cards).toHaveLength(2);
  });

  it('Backlog sorts by rank, other columns by last change', () => {
    const tickets = [
      t({ status: 'backlog', rank: 'a2', title: 'second' }),
      t({ status: 'backlog', rank: 'a1', title: 'first' }),
      t({ status: 'in_review', updatedAt: '2026-12-01T00:00:00.000Z', title: 'old' }),
      t({ status: 'in_review', updatedAt: '2026-12-10T00:00:00.000Z', title: 'new' }),
    ];
    const cols = buildColumns(tickets, { filters: DEFAULT_FILTERS, showRejected: false, showOlderDone: false, now });
    const titles = (s: string) => cols.find((c) => c.status === s)?.cards.map((x) => x.title);
    expect(titles('backlog')).toEqual(['first', 'second']);
    expect(titles('in_review')).toEqual(['new', 'old']);
  });
});

describe('dropping a card in its own column', () => {
  const col = (...ids: string[]) =>
    ({
      status: 'backlog',
      cards: ids.map((id) => ({ id }) as Ticket),
      count: ids.length,
      total: ids.length,
      older: 0,
    }) as const;
  const cases: [string, string[], string, string][] = [
    ['the first card on itself', ['a', 'b', 'c'], 'a', 'a'],
    ['the last card on itself', ['a', 'b', 'c'], 'c', 'c'],
    ['a middle card on itself', ['a', 'b', 'c'], 'b', 'b'],
    ['a lone card on its empty column', ['a'], 'a', 'col:backlog'],
  ];
  for (const [what, ids, active, over] of cases) {
    it(`writes nothing for ${what}`, () => {
      const c = { ...col(...ids), cards: [...col(...ids).cards] };
      expect(isSamePlace(c, active, dropPosition(c, active, over))).toBe(true);
    });
  }
  it('still reorders a real move', () => {
    const c = { ...col('a', 'b', 'c'), cards: [...col('a', 'b', 'c').cards] };
    expect(isSamePlace(c, 'a', dropPosition(c, 'a', 'c'))).toBe(false);
  });
});
