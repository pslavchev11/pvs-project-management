import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

  it('the theme toggle sets .dark on <html>', async () => {
    render(<App api={createMockApi({ settings: { 'ui.theme': 'light' } })} mock />);
    const toggle = await screen.findByTestId('theme-toggle');
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('the settings page lists the tools from tools.check', async () => {
    window.location.hash = '#/settings';
    render(<App api={createMockApi()} mock />);
    const tools = await screen.findByTestId('tools');
    expect(await within(tools).findByText('worca')).toBeTruthy();
    expect(tools.querySelectorAll('tbody tr')).toHaveLength(5);
  });
});
