import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createMockApi } from '../../api/mock';
import { MOCK_SPACE_ID } from '../../api/mock-tickets';
import { App } from '../../app/App';
import { initI18n } from '../../i18n';

beforeAll(() => {
  initI18n('en');
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const click = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el);
  });
};
const drawer = () => screen.getByRole('dialog');
const button = (name: string) => within(drawer()).findByRole('button', { name });
const panel = () => within(drawer()).getByTestId('agent-panel');
const card = (key: string) => document.querySelector<HTMLElement>(`[data-ticket-key="${key}"][tabindex]`);

/** The seeded agent ticket in Ready (TRV-4), open in the drawer. */
async function open(stepMs = 5, key = 'TRV-4') {
  const api = createMockApi({ agent: { stepMs } });
  const list = await api.invoke('tickets.list', { spaceId: MOCK_SPACE_ID });
  const ticket = list.ok ? list.value.find((t) => t.key === key) : undefined;
  if (!ticket) throw new Error(`no ${key}`);
  window.location.hash = `#/board?ticket=${key}`;
  render(<App api={api} mock />);
  await screen.findByRole('dialog');
  return { api, id: ticket.id };
}

describe('Agent panel', () => {
  it('start → question answered here → PR → changes on the same PR → merged', async () => {
    const { api, id } = await open();
    await click(await button('Start the agent'));

    const form = await within(drawer()).findByTestId('clarify-form');
    expect(card('TRV-4')?.textContent).toContain('Needs you');
    const radio = (name: RegExp) => within(form).getByRole<HTMLInputElement>('radio', { name });
    expect(radio(/Only on the details page/).checked).toBe(true);
    expect(radio(/Yes/).checked).toBe(true);
    await click(radio(/Other/));
    const send = within(form).getByRole('button', { name: 'Send answer' });
    expect(send.getAttribute('aria-disabled')).toBe('true');
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: 'In the footer' } });
    await click(send);

    const review = await within(drawer()).findByTestId('review-panel');
    expect(review.textContent).toContain('Opened by run 1');
    expect(panel().textContent).toContain('Done');
    await waitFor(() => expect(within(drawer()).getByTestId('history').textContent).toContain('In the footer'));

    await click(await button('Request changes'));
    const ask = await screen.findByRole('dialog', { name: 'Request changes' });
    fireEvent.change(within(ask).getByRole('textbox'), { target: { value: 'Smaller font' } });
    await click(within(ask).getByRole('button', { name: 'Request changes' }));
    expect(await within(drawer()).findByText('Updated by run 2 · requested changes')).toBeTruthy();
    expect(within(drawer()).getByTestId('agent-attempts').textContent).toContain('Run 1');

    await waitFor(async () => expect((await button('Merge')).getAttribute('aria-disabled')).toBeNull());
    await click(await button('Merge'));
    await click(
      within(await screen.findByRole('dialog', { name: /^Merge PR/ })).getByRole('button', { name: 'Merge' }),
    );
    await waitFor(() => expect(card('TRV-4')?.dataset.status).toBe('done'));
    const runs = await api.invoke('agents.runs', { ticketId: id });
    expect(runs.ok && runs.value.map((r) => [r.attempt, r.kind, r.prState])).toEqual([
      [2, 'changes', 'merged'],
      [1, 'new', 'open'],
    ]);
  });

  it('a kind PPM cannot answer points to worca; a pause offers Resume, with the reset time', async () => {
    const { api, id } = await open();
    await click(await button('Start the agent'));
    await within(drawer()).findByTestId('clarify-form');
    await act(async () => api.agent.question(id, { kind: 'plan', answerable: false, questions: [] }));
    await waitFor(() => expect(panel().textContent).toContain('only be answered in worca'));
    expect(within(panel()).queryByTestId('clarify-form')).toBeNull();
    expect(within(panel()).getByRole('button', { name: 'Open in worca' })).toBeTruthy();
    expect(within(drawer()).queryByRole('button', { name: 'Send the agent back to work' })).toBeNull();

    await act(async () =>
      api.agent.pause(id, 'usage_limit', { limitResetAt: '2026-12-26T18:00:00.000Z', question: null }),
    );
    await waitFor(() => expect(panel().textContent).toContain('usage limit is reached. It resets at'));
    await click(await button('Resume'));
    await waitFor(() => expect(card('TRV-4')?.dataset.status).toMatch(/in_progress|in_review/));
    const runs = await api.invoke('agents.runs', { ticketId: id });
    expect(runs.ok && runs.value).toHaveLength(1);
  });

  it('stopping asks first, because a stopped run cannot be resumed', async () => {
    const { api, id } = await open(30);
    await click(await button('Start the agent'));
    await within(drawer()).findByTestId('clarify-form');
    await click(await button('Stop the agent'));
    const sure = await screen.findByRole('dialog', { name: 'Stop the agent on TRV-4?' });
    await click(within(sure).getByRole('button', { name: 'Stop the agent' }));
    await waitFor(() => expect(panel().dataset.state).toBe('stopped'));
    expect(await button('Start over')).toBeTruthy();
    const runs = await api.invoke('agents.runs', { ticketId: id });
    expect(runs.ok && runs.value[0]?.state).toBe('stopped');
  });

  it('a start that fails leaves the card in Ready, marked, with the reason in the drawer', async () => {
    const { api } = await open();
    await act(async () => void api.agent.worca({ problem: 'START_FAILED', message: 'EACCES: permission denied' }));
    await click(await button('Start the agent'));
    await waitFor(() => expect(card('TRV-4')?.textContent).toContain("Couldn't start"));
    expect(card('TRV-4')?.dataset.status).toBe('ready');
    await waitFor(() => expect(panel().textContent).toContain('EACCES'));
  });
});

describe('Review panel', () => {
  it('a draft is marked ready and merged in one step', async () => {
    const { api, id } = await open(5, 'TRV-6');
    await act(async () => api.setPr(id, 'open', { draft: true, canMerge: false, reasons: ['DRAFT'] }));
    await waitFor(async () => expect((await button('Merge')).getAttribute('aria-disabled')).toBeNull());
    await click(await button('Merge'));
    const dialog = await screen.findByRole('dialog', { name: /^Mark PR #12 ready for review and merge it/ });
    await click(within(dialog).getByRole('button', { name: 'Mark ready and merge' }));
    await waitFor(() => expect(card('TRV-6')?.dataset.status).toBe('done'));
  });

  it('a PR closed without a merge moves nothing: reopen it, or mark the ticket done', async () => {
    const { api, id } = await open(5, 'TRV-6');
    await act(async () => api.setPr(id, 'closed'));
    const review = await within(drawer()).findByTestId('review-panel');
    await waitFor(() => expect(review.textContent).toContain('Closed'));
    expect(card('TRV-6')?.dataset.status).toBe('in_review');
    expect(within(review).queryByRole('button', { name: 'Merge' })).toBeNull();
    await click(within(review).getByRole('button', { name: 'Reopen pull request' }));
    await waitFor(() => expect(within(review).getByRole('button', { name: 'Merge' })).toBeTruthy());

    await act(async () => api.setPr(id, 'closed'));
    await click(await within(review).findByRole('button', { name: 'Mark done' }));
    await waitFor(() => expect(card('TRV-6')?.dataset.status).toBe('done'));
  });
});
