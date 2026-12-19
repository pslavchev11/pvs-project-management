import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock';
import { initI18n } from '../i18n';
import { App } from './App';

beforeAll(() => {
  initI18n('en');
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const navLabels = () =>
  within(screen.getByRole('navigation'))
    .getAllByRole('link')
    .map((a) => a.textContent);

describe('App shell on the mock API', () => {
  it('renders the top bar, the default page and the mock banner', async () => {
    render(<App api={createMockApi()} mock />);
    expect(await screen.findByTestId('topbar')).toBeTruthy();
    expect(navLabels()).toEqual(['My tickets', 'All tickets', 'Board', 'Workflow']);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Board');
    expect(screen.getByTestId('mock-banner')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Travelmc/ })).toBeTruthy();
  });

  it('switching to BG changes the labels and stores the choice', async () => {
    const api = createMockApi();
    render(<App api={api} mock />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'bg' }));
    });
    expect(navLabels()).toEqual(['Моите тикети', 'Всички тикети', 'Табло', 'Работен процес']);
    expect(screen.getByRole('button', { name: 'Нов тикет' })).toBeTruthy();
    expect(document.documentElement.lang).toBe('bg');
    expect(await api.invoke('settings.get', { key: 'ui.language' })).toMatchObject({ value: { value: 'bg' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'en' }));
    });
    expect(navLabels()[2]).toBe('Board');
  });

  it('the theme toggle sets data-theme on <html> and stores the choice', async () => {
    const api = createMockApi({ settings: { 'ui.theme': 'light' } });
    render(<App api={api} mock />);
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('theme-toggle'));
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(await api.invoke('settings.get', { key: 'ui.theme' })).toMatchObject({ value: { value: 'dark' } });
  });

  it.each([
    [false, 'dark'],
    [true, 'light'],
  ])('the system preference follows the OS (prefers light: %s → %s)', async (prefersLight, expected) => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes('light') ? prefersLight : !prefersLight,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
    try {
      render(<App api={createMockApi({ settings: { 'ui.theme': 'system' } })} mock />);
      await waitFor(() => expect(document.documentElement.dataset.theme).toBe(expected));
    } finally {
      window.matchMedia = original;
    }
  });

  it('the settings page lists the tools from tools.check', async () => {
    window.location.hash = '#/settings';
    render(<App api={createMockApi()} mock />);
    const tools = await screen.findByTestId('tools');
    expect(await within(tools).findByText('worca')).toBeTruthy();
    expect(tools.querySelectorAll('tbody tr')).toHaveLength(5);
  });
});
