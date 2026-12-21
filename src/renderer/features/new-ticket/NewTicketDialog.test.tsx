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

async function open(api = createMockApi()) {
  window.location.hash = '#/board';
  render(<App api={api} mock />);
  await screen.findByRole('button', { name: /^Space: / });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'New ticket' }));
  });
  return { api, dialog: await screen.findByRole('dialog', { name: 'New ticket' }) };
}

describe('New ticket', () => {
  it('needs a title; Ctrl+Enter creates it in Submitted with the agent defaults', async () => {
    const { api, dialog } = await open();
    const create = within(dialog).getByRole('button', { name: 'Create ticket' });
    expect(create.getAttribute('aria-disabled')).toBe('true');
    const title = within(dialog).getByRole('textbox', { name: 'Title' });
    fireEvent.change(title, { target: { value: 'Add a dark map style' } });
    expect(create.getAttribute('aria-disabled')).toBeNull();
    expect(within(dialog).getByRole('checkbox', { name: 'Let the agent ask questions first' })).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(title, { key: 'Enter', ctrlKey: true });
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('TRV-7 created')).toBeTruthy();
    const list = await api.invoke('tickets.list', { spaceId: MOCK_SPACE_ID });
    expect(list.ok && list.value.find((t) => t.key === 'TRV-7')).toMatchObject({
      status: 'submitted',
      route: 'agent',
      agentAskQuestions: true,
      agentPrMode: 'ready',
      systemId: null,
    });
    expect(document.querySelector('[data-ticket-key="TRV-7"]')?.getAttribute('data-status')).toBe('submitted');
  });

  it('closing with text typed asks first', async () => {
    const { dialog } = await open();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Title' }), { target: { value: 'half a thought' } });
    await act(async () => {
      fireEvent.keyDown(dialog, { key: 'Escape' });
    });
    const confirm = await screen.findByRole('dialog', { name: 'Discard this ticket?' });
    await act(async () => {
      fireEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }));
    });
    expect(screen.getByRole('dialog', { name: 'New ticket' })).toBeTruthy();
    expect(screen.getByDisplayValue('half a thought')).toBeTruthy();
  });

  it('without systems, links to Settings › Systems and the agent route stays selectable', async () => {
    const { dialog } = await open(createMockApi({ tickets: false }));
    expect(await within(dialog).findByRole('link', { name: 'Add one in Settings › Systems' })).toBeTruthy();
    expect(within(dialog).getByRole('radio', { name: 'Claude agent' }).getAttribute('data-state')).toBe('on');
  });

  it('the systems link asks before dropping a draft, then goes to Settings', async () => {
    const { dialog } = await open(createMockApi({ tickets: false }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Title' }), { target: { value: 'half a thought' } });
    await act(async () => {
      fireEvent.click(await within(dialog).findByRole('link', { name: 'Add one in Settings › Systems' }));
    });
    const confirm = await screen.findByRole('dialog', { name: 'Discard this ticket?' });
    expect(window.location.hash).toBe('#/board');
    await act(async () => {
      fireEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }));
    });
    expect(screen.getByDisplayValue('half a thought')).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('link', { name: 'Add one in Settings › Systems' }));
    });
    await act(async () => {
      fireEvent.click(
        within(await screen.findByRole('dialog', { name: 'Discard this ticket?' })).getByRole('button', {
          name: 'Discard',
        }),
      );
    });
    await waitFor(() => expect(window.location.hash).toBe('#/settings'));
    expect(screen.queryByRole('dialog', { name: 'New ticket' })).toBeNull();
  });

  it('the preview renders markdown without raw HTML', async () => {
    const { dialog } = await open();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Description' }), {
      target: {
        value: '**bold** <img src=x onerror="alert(1)"> [gh](https://github.com/x) [bad](https://evil.example)',
      },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('radio', { name: 'Preview' }));
    });
    const preview = within(dialog).getByTestId('markdown-preview');
    expect(preview.querySelector('strong')?.textContent).toBe('bold');
    expect(preview.querySelector('img')).toBeNull();
    expect(preview.querySelectorAll('a')).toHaveLength(1);
    expect(preview.querySelector('a')?.getAttribute('href')).toBe('https://github.com/x');
  });
});
