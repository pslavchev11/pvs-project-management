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

const drawer = () => screen.getByRole('dialog');
const click = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el);
  });
};

describe('Ticket drawer', () => {
  it('a person-route ticket goes Submitted → Done from the drawer, and the history lists every step with role A', async () => {
    const api = createMockApi();
    const created = await api.invoke('tickets.create', {
      spaceId: MOCK_SPACE_ID,
      title: 'Write the release notes',
      type: 'chore',
      route: 'person',
    });
    if (!created.ok) throw new Error(created.error.message);
    window.location.hash = `#/board?ticket=${created.value.key}`;
    render(<App api={api} mock />);
    await screen.findByRole('dialog');

    for (const [button, status] of [
      ['Approve', 'Backlog'],
      ['Mark ready', 'Ready'],
      ['Start work', 'In progress'],
      ['Send to review', 'In review'],
      ['Mark done', 'Done'],
    ] as const) {
      await click(await within(drawer()).findByRole('button', { name: button }));
      await waitFor(() => expect(within(drawer()).getAllByText(status).length).toBeGreaterThan(0));
    }
    const history = await within(drawer()).findByTestId('history');
    await waitFor(() => expect(history.querySelectorAll('li')).toHaveLength(6));
    const actions = [...history.querySelectorAll('li')].map((li) => li.dataset.action);
    expect(actions).toEqual(['mark_done', 'send_to_review', 'start_work', 'mark_ready', 'approve', 'created']);
    for (const li of [...history.querySelectorAll('li')].slice(0, 5)) {
      expect(li.textContent).toContain('by You as approver');
    }
  }, 20_000);

  it('shows refused actions with the reason, the review panel and the agent placeholder', async () => {
    window.location.hash = '#/board?ticket=TRV-6';
    render(<App api={createMockApi()} mock />);
    const d = await screen.findByRole('dialog');
    const markDone = await within(d).findByRole('button', { name: 'Mark done' });
    expect(markDone.getAttribute('aria-disabled')).toBe('true');
    const review = within(d).getByTestId('review-panel');
    expect(review.textContent).toContain('#12');
    const merge = within(review).getByRole('button', { name: 'Merge' });
    expect(merge.getAttribute('aria-disabled')).toBe('true');
    expect(review.textContent).toContain('1 check is still running');
    expect(within(d).getByTestId('agent-panel').textContent).toContain('Agent not connected yet');
  });

  it('edits the title, logs it, and Escape closes and returns focus to the card', async () => {
    window.location.hash = '#/board';
    render(<App api={createMockApi()} mock />);
    const card = await screen.findByText('Export bookings as CSV');
    const cardEl = card.closest<HTMLElement>('[data-ticket-key]') as HTMLElement;
    cardEl.focus();
    await act(async () => {
      fireEvent.keyDown(cardEl, { key: 'Enter' });
    });
    await waitFor(() => expect(window.location.hash).toContain('ticket=TRV-2'));
    const d = await screen.findByRole('dialog');
    const title = await within(d).findByRole('textbox', { name: 'Title' });
    fireEvent.change(title, { target: { value: 'Export bookings as CSV and XLSX' } });
    await act(async () => {
      fireEvent.keyDown(title, { key: 'Enter' });
    });
    await waitFor(() =>
      expect(within(d).getByTestId('history').querySelector('li')?.textContent).toContain('Edited (title)'),
    );
    expect(await screen.findByText('Export bookings as CSV and XLSX', { selector: 'p' })).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(d, { key: 'Escape' });
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.hash).toBe('#/board');
    await waitFor(() => expect(document.activeElement?.getAttribute('data-ticket-key')).toBe('TRV-2'));
  });

  it('says so when the key does not exist', async () => {
    window.location.hash = '#/board?ticket=TRV-404';
    render(<App api={createMockApi()} mock />);
    expect(await screen.findByText('No ticket TRV-404 in this space.')).toBeTruthy();
  });
});
