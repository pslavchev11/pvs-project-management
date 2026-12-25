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

  it('shows refused actions with the reason, the review panel and the finished run', async () => {
    window.location.hash = '#/board?ticket=TRV-6';
    render(<App api={createMockApi()} mock />);
    const d = await screen.findByRole('dialog');
    const markDone = await within(d).findByRole('button', { name: 'Mark done' });
    expect(markDone.getAttribute('aria-disabled')).toBe('true');
    const review = within(d).getByTestId('review-panel');
    expect(review.textContent).toContain('#12');
    const merge = within(review).getByRole('button', { name: 'Merge' });
    expect(merge.getAttribute('aria-disabled')).toBe('true');
    expect(review.textContent).toContain('Checks are still running');
    expect(review.textContent).toContain('Opened by run 1');
    await waitFor(() => expect(within(d).getByTestId('agent-panel').textContent).toContain('$0.84'));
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

  it('Escape in an edited title undoes the edit and keeps the drawer open; in the description editor it keeps the text', async () => {
    window.location.hash = '#/board?ticket=TRV-2';
    render(<App api={createMockApi()} mock />);
    const d = await screen.findByRole('dialog');
    const title = await within(d).findByRole('textbox', { name: 'Title' });
    fireEvent.change(title, { target: { value: 'Something else' } });
    await act(async () => {
      fireEvent.keyDown(title, { key: 'Escape' });
    });
    expect(screen.getByRole('dialog')).toBe(d);
    expect((title as HTMLInputElement).value).toBe('Export bookings as CSV');
    expect(window.location.hash).toBe('#/board?ticket=TRV-2');

    await click(within(d).getByRole('button', { name: 'Edit' }));
    const description = within(d).getByRole('textbox', { name: 'Description' });
    fireEvent.change(description, { target: { value: 'Columns: date, hotel, total.' } });
    await act(async () => {
      fireEvent.keyDown(description, { key: 'Escape' });
    });
    expect(screen.getByRole('dialog')).toBe(d);
    expect((description as HTMLTextAreaElement).value).toBe('Columns: date, hotel, total.');

    // With nothing to undo, Escape closes the drawer as usual.
    await act(async () => {
      fireEvent.keyDown(title, { key: 'Escape' });
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('an action clicked right after a title edit waits for the save and sends its version (no false conflict)', async () => {
    window.location.hash = '#/board?ticket=TRV-1';
    render(<App api={createMockApi()} mock />);
    const d = await screen.findByRole('dialog');
    const title = await within(d).findByRole('textbox', { name: 'Title' });
    fireEvent.change(title, { target: { value: 'Search results flicker on scroll (Safari)' } });
    // Clicking the button blurs the field first: the save and the action leave in the same moment.
    await act(async () => {
      fireEvent.blur(title);
      fireEvent.click(within(d).getByRole('button', { name: 'Approve' }));
    });
    await waitFor(() =>
      expect(document.querySelector('[data-ticket-key="TRV-1"][tabindex]')?.getAttribute('data-status')).toBe(
        'backlog',
      ),
    );
    expect(screen.queryByText(/changed by someone else|Changed while/i)).toBeNull();
    const history = within(d).getByTestId('history');
    await waitFor(() =>
      expect([...history.querySelectorAll('li')].map((li) => li.dataset.action)).toEqual([
        'approve',
        'edited',
        'created',
      ]),
    );
  });

  it('closing goes back in the history instead of adding an entry', async () => {
    window.location.hash = '#/board';
    render(<App api={createMockApi()} mock />);
    const card = await screen.findByText('Export bookings as CSV');
    await act(async () => {
      fireEvent.click(card);
    });
    await screen.findByRole('dialog');
    const length = window.history.length;
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    });
    await waitFor(() => expect(window.location.hash).toBe('#/board'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.history.length).toBe(length);
    // We went back, so Forward reopens the ticket.
    await act(async () => {
      window.history.forward();
    });
    await waitFor(() => expect(window.location.hash).toBe('#/board?ticket=TRV-2'));
  });

  it('opened from a table row, Escape returns focus to that row', async () => {
    window.location.hash = '#/tickets/all';
    render(<App api={createMockApi()} mock />);
    const opener = await screen.findByRole('button', { name: 'Export bookings as CSV' });
    opener.focus();
    await act(async () => {
      fireEvent.click(opener);
    });
    const d = await screen.findByRole('dialog');
    await act(async () => {
      fireEvent.keyDown(d, { key: 'Escape' });
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('says so when the key does not exist', async () => {
    window.location.hash = '#/board?ticket=TRV-404';
    render(<App api={createMockApi()} mock />);
    expect(await screen.findByText('No ticket TRV-404 in this space.')).toBeTruthy();
  });
});
