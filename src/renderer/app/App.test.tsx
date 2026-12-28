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
  // applyTheme writes to <html>, which outlives each render: no test may inherit the last one's theme.
  delete document.documentElement.dataset.theme;
});

const navLabels = () =>
  within(within(screen.getByTestId('topbar')).getByRole('navigation'))
    .getAllByRole('link')
    .map((a) => a.textContent);

describe('App shell on the mock API', () => {
  it('renders the top bar, the default page and the mock banner', async () => {
    render(<App api={createMockApi()} mock />);
    expect(await screen.findByTestId('topbar')).toBeTruthy();
    expect(navLabels()).toEqual(['My tickets', 'All tickets', 'Board', 'Workflow']);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Board');
    expect(screen.getByTestId('mock-banner')).toBeTruthy();
    expect(await screen.findByRole('button', { name: /Travelmc/ })).toBeTruthy();
  });

  it('first run: creates a Default space when there is none', async () => {
    const api = createMockApi({ tickets: false });
    render(<App api={api} mock />);
    expect(await screen.findByRole('button', { name: 'Space: Default' })).toBeTruthy();
    expect(await api.invoke('spaces.list', null)).toMatchObject({ ok: true, value: [{ key: 'DEF', name: 'Default' }] });
  });

  it('the space switcher stores the choice in settings', async () => {
    const api = createMockApi();
    await api.invoke('spaces.create', { key: 'ACME', name: 'Acme' });
    render(<App api={api} mock />);
    const trigger = await screen.findByRole('button', { name: 'Space: Acme' });
    await act(async () => {
      fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('menuitem', { name: /Travelmc/ }));
    });
    expect(await screen.findByRole('button', { name: 'Space: Travelmc' })).toBeTruthy();
    const stored = await api.invoke('settings.get', { key: 'ui.space' });
    expect(stored).toMatchObject({ ok: true, value: { value: 'space-trv' } });
  });

  it('the space switcher lists the repositories and filters by the one picked', async () => {
    const api = createMockApi();
    const r = await api.invoke('systems.list', { spaceId: 'space-trv' });
    const [first] = r.ok ? r.value : [];
    if (!first) throw new Error('the mock has no systems');
    render(<App api={api} mock />);
    const pick = async (trigger: string, item: string | RegExp) => {
      const button = await screen.findByRole('button', { name: trigger });
      await act(async () => {
        fireEvent.pointerDown(button, { button: 0, pointerType: 'mouse' });
      });
      await act(async () => {
        fireEvent.click(await screen.findByRole('menuitem', { name: item }));
      });
    };
    await pick('Space: Travelmc', new RegExp(`^${first.name}`));
    expect(window.location.hash).toBe(`#/board?system=${first.id}`);
    await pick(`Space: Travelmc / ${first.name}`, 'All repositories');
    expect(window.location.hash).toBe('#/board');
    // A page without filters: go to the board.
    act(() => {
      window.location.hash = '#/settings';
    });
    await screen.findByRole('heading', { level: 1, name: /Settings|General/ });
    await pick('Space: Travelmc', new RegExp(`^${first.name}`));
    expect(window.location.hash).toBe(`#/board?system=${first.id}`);
  });

  it('a notification opens its ticket, also when that is in another space', async () => {
    const mock = createMockApi();
    let notified: ((e: { key: string; spaceId: string }) => void) | null = null;
    const api: typeof mock = {
      ...mock,
      on: (event, listener) => {
        if (event === 'app.openTicket') notified = listener as never;
        return mock.on(event, listener);
      },
    };
    const list = await api.invoke('tickets.list', { spaceId: 'space-trv' });
    const ticket = list.ok ? list.value[0] : undefined;
    if (!ticket) throw new Error('the mock has no tickets');
    await api.invoke('spaces.create', { key: 'ACME', name: 'Acme' });
    render(<App api={api} mock />);
    await screen.findByRole('button', { name: 'Space: Acme' });
    act(() => notified?.({ key: ticket.key, spaceId: ticket.spaceId }));
    expect(await screen.findByRole('button', { name: 'Space: Travelmc', hidden: true })).toBeTruthy();
    const drawer = await screen.findByRole('dialog');
    await waitFor(() => expect(drawer.textContent).toContain(ticket.title));
  });

  it('the bell counts tickets waiting on you and is hidden at zero', async () => {
    render(<App api={createMockApi()} mock />);
    // The seed has one ticket In review.
    expect(await screen.findByRole('button', { name: 'Waiting on you: 1' })).toBeTruthy();
    cleanup();
    render(<App api={createMockApi({ tickets: false })} mock />);
    await screen.findByRole('button', { name: 'Space: Default' });
    expect(screen.queryByTestId('bell')).toBeNull();
  });

  it('switching to BG changes the labels and stores the choice', async () => {
    const api = createMockApi();
    render(<App api={api} mock />);
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'BG' }));
    });
    expect(navLabels()).toEqual(['Моите тикети', 'Всички тикети', 'Табло', 'Работен процес']);
    expect(screen.getByRole('button', { name: 'Нов тикет' })).toBeTruthy();
    expect(document.documentElement.lang).toBe('bg');
    expect(await api.invoke('settings.get', { key: 'ui.language' })).toMatchObject({ value: { value: 'bg' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'EN' }));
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
      // Start from the opposite theme, so the assertion can only pass if the provider set it.
      document.documentElement.dataset.theme = expected === 'dark' ? 'light' : 'dark';
      render(<App api={createMockApi({ settings: { 'ui.theme': 'system' } })} mock />);
      await waitFor(() => expect(document.documentElement.dataset.theme).toBe(expected));
    } finally {
      window.matchMedia = original;
    }
  });

  it('a stored theme that loads late does not undo a choice the user already made', async () => {
    const api = createMockApi({ settings: { 'ui.theme': 'dark' } });
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const slow: typeof api = {
      ...api,
      // The read happens now (sees the stored "dark"); only its answer arrives late.
      invoke: (async (channel: string, input: unknown) => {
        const answer = await (api.invoke as (c: string, i: unknown) => Promise<unknown>)(channel, input);
        if (channel === 'settings.get') await gate;
        return answer;
      }) as typeof api.invoke,
    };
    render(<App api={slow} mock />);
    const toggle = await screen.findByTestId('theme-toggle');
    // Before the stored "dark" arrives: the default resolves to light (jsdom's OS), toggle → dark → toggle → light.
    await act(async () => {
      fireEvent.click(toggle);
    });
    await act(async () => {
      fireEvent.click(toggle);
    });
    const chosen = document.documentElement.dataset.theme;
    await act(async () => {
      release();
      await gate;
    });
    expect(document.documentElement.dataset.theme).toBe(chosen);
  });

  it('the settings page lists the tools from tools.check', async () => {
    window.location.hash = '#/settings';
    render(<App api={createMockApi()} mock />);
    const tools = await screen.findByTestId('tools');
    expect(await within(tools).findByText('worca')).toBeTruthy();
    expect(tools.querySelectorAll('tbody tr')).toHaveLength(5);
  });
});
