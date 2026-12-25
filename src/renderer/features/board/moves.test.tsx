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

const card = (key: string) => {
  const el = document.querySelector<HTMLElement>(`[data-ticket-key="${key}"][tabindex]`);
  if (!el) throw new Error(`no card ${key}`);
  return el;
};

/** Focus a card and press M: the Move to menu. */
async function openMenu(key: string) {
  const el = card(key);
  el.focus();
  await act(async () => {
    fireEvent.keyDown(el, { key: 'm' });
  });
  return screen.findByRole('menu', { name: `Move ${key} to` });
}

async function setup() {
  window.location.hash = '#/board';
  const api = createMockApi({ agent: { stepMs: 200 } });
  render(<App api={api} mock />);
  await screen.findByText('Search results flicker on scroll');
  return api;
}

describe('Move to menu (keyboard alternative to dragging)', () => {
  it('lists the engine targets, dims the rest with a reason, and moves the card', async () => {
    await setup();
    const menu = await openMenu('TRV-1');
    const backlog = within(menu).getByRole('menuitem', { name: /Backlog/ });
    expect(backlog.hasAttribute('data-disabled')).toBe(false);
    const done = within(menu).getByRole('menuitem', { name: /Done/ });
    expect(done.hasAttribute('data-disabled')).toBe(true);
    expect(done.textContent).toContain('Submitted → Done is not a step in the workflow.');
    await act(async () => {
      fireEvent.click(backlog);
    });
    await waitFor(() => expect(card('TRV-1').dataset.status).toBe('backlog'));
  });

  it('Needs info asks for a question; a blank one cannot be sent, and cancel leaves the card and refocuses it', async () => {
    await setup();
    const menu = await openMenu('TRV-1');
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: /Needs info/ }));
    });
    const dialog = await screen.findByRole('dialog', { name: 'Ask for information' });
    const ask = within(dialog).getByRole('button', { name: 'Ask' });
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '   ' } });
    expect(ask.getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      fireEvent.click(ask);
    });
    expect(screen.getByRole('dialog')).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(card('TRV-1').dataset.status).toBe('submitted');
    await waitFor(() => expect(document.activeElement).toBe(card('TRV-1')));
  });

  it('a question moves the card to Needs info and lands in the history', async () => {
    const api = await setup();
    const menu = await openMenu('TRV-1');
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: /Needs info/ }));
    });
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByRole('textbox');
    fireEvent.change(field, { target: { value: '  Which browser?  ' } });
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    });
    await waitFor(() => expect(card('TRV-1').dataset.status).toBe('needs_info'));
    const id = card('TRV-1').dataset.ticketId as string;
    const events = await api.invoke('tickets.events', { id });
    expect(events.ok && events.value.at(-1)).toMatchObject({
      action: 'ask_for_info',
      payload: { question: 'Which browser?' },
    });
  });

  it('an agent-route card sent to In progress waits in Ready until the agent has started', async () => {
    await setup();
    const menu = await openMenu('TRV-4');
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: /In progress/ }));
    });
    await waitFor(() => {
      expect(card('TRV-4').textContent).toMatch(/Queued #1|Starting…/);
      expect(card('TRV-4').dataset.status).toBe('ready');
    });
    await waitFor(() => expect(card('TRV-4').dataset.status).toBe('in_progress'));
  });

  it('a card with an open PR sent to Done asks to merge, and stays In review when GitHub refuses', async () => {
    await setup();
    const menu = await openMenu('TRV-6');
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: /Done/ }));
    });
    const dialog = await screen.findByRole('dialog', { name: 'Merge PR #12 into main (squash)?' });
    expect(dialog.textContent).toContain('Checks are still running');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    });
    expect(await screen.findByText("GitHub won't merge this pull request yet.")).toBeTruthy();
    expect(card('TRV-6').dataset.status).toBe('in_review');
  });
});
