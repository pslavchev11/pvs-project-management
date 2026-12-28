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

const keys = () =>
  [...screen.getByTestId('ticket-table').querySelectorAll<HTMLElement>('tbody tr')].map((r) => r.dataset.ticketKey);

describe('ticket lists', () => {
  it('All tickets: sortable columns, the sort kept in the URL', async () => {
    window.location.hash = '#/tickets/all';
    render(<App api={createMockApi()} mock />);
    await waitFor(() => expect(keys()).toHaveLength(6));
    const keyHeader = screen.getByRole('columnheader', { name: 'Key' });
    await act(async () => {
      fireEvent.click(within(keyHeader).getByRole('button'));
    });
    expect(keyHeader.getAttribute('aria-sort')).toBe('ascending');
    expect(keys()).toEqual(['TRV-1', 'TRV-2', 'TRV-3', 'TRV-4', 'TRV-5', 'TRV-6']);
    expect(window.location.hash).toBe('#/tickets/all?sort=key&dir=asc');
    await act(async () => {
      fireEvent.click(within(keyHeader).getByRole('button'));
    });
    expect(keys()[0]).toBe('TRV-6');
    await act(async () => {
      fireEvent.click(within(screen.getByRole('columnheader', { name: 'Status' })).getByRole('button'));
    });
    expect(keys()).toEqual(['TRV-1', 'TRV-3', 'TRV-2', 'TRV-4', 'TRV-5', 'TRV-6']);
  });

  it('My tickets pins "Mine" (no toggle) and keeps the other filters', async () => {
    window.location.hash = '#/tickets/mine?type=bug';
    render(<App api={createMockApi()} mock />);
    await waitFor(() => expect(keys()).toEqual(['TRV-6', 'TRV-1']));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('My tickets');
    expect(screen.queryByRole('button', { name: 'Mine' })).toBeNull();
  });

  it('a status and a route in the URL filter the list, show in the bar and clear with the rest', async () => {
    window.location.hash = '#/tickets/all?status=in_progress&route=person';
    render(<App api={createMockApi()} mock />);
    await waitFor(() => expect(keys()).toEqual(['TRV-5']));
    expect(screen.getByRole('combobox', { name: 'Status: In progress' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Route: Person' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    });
    expect(keys()).toHaveLength(6);
    expect(window.location.hash).toBe('#/tickets/all');
  });

  it('a row opens the drawer', async () => {
    window.location.hash = '#/tickets/all';
    render(<App api={createMockApi()} mock />);
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Export bookings as CSV' }));
    });
    await waitFor(() => expect(window.location.hash).toBe('#/tickets/all?ticket=TRV-2'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});
