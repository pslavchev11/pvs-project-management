import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createMockApi } from '../../api/mock';
import { App } from '../../app/App';
import { initI18n } from '../../i18n';

beforeAll(() => {
  initI18n('en');
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const rows = () =>
  [...screen.getByTestId('backlog-list').querySelectorAll<HTMLElement>('li[data-ticket-key]')].map(
    (li) => li.dataset.ticketKey,
  );

describe('Backlog sub-tab', () => {
  it('lists the Backlog column by rank, keeps the filters, and links back to the board', async () => {
    window.location.hash = '#/board/backlog?type=chore';
    render(<App api={createMockApi()} mock />);
    await waitFor(() => expect(rows()).toEqual(['TRV-3']));
    const tabs = screen.getByRole('navigation', { name: 'Board views' });
    expect(within(tabs).getByRole('link', { name: 'Backlog' }).getAttribute('aria-current')).toBe('page');
    expect(within(tabs).getByRole('link', { name: 'Board' }).getAttribute('href')).toBe('#/board?type=chore');
  });

  it('bulk Mark ready moves what it can and reports what the engine refused', async () => {
    window.location.hash = '#/board/backlog';
    render(<App api={createMockApi()} mock />);
    await waitFor(() => expect(rows()).toEqual(['TRV-2', 'TRV-3']));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Mark ready (2)' }));
    });
    expect(await screen.findByText('Marked ready: 1')).toBeTruthy();
    expect(await screen.findByText('Not marked ready: 1')).toBeTruthy();
    expect(screen.getAllByText(/TRV-3: The system isn't registered in worca yet/).length).toBeGreaterThan(0);
    await waitFor(() => expect(rows()).toEqual(['TRV-3']));
  });
});
