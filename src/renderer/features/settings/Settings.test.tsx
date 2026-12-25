import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

describe('Settings › GitHub', () => {
  it('signed in through gh: shows the login and "token from GitHub CLI" without asking for anything', async () => {
    window.location.hash = '#/settings/github';
    render(<App api={createMockApi()} mock />);
    const account = await screen.findByTestId('github-account');
    expect(account.textContent).toContain('Signed in as you');
    expect(within(account).getByTestId('token-source').textContent).toBe('Token from GitHub CLI');
    expect(screen.queryByLabelText('Token')).toBeNull();
    expect(screen.getByText(/Organisation repos are never accessed/)).toBeTruthy();
    // The gear stays lit on the sub-pages.
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
  });

  it('signed out: the command to run, and a token field that refuses non-tokens', async () => {
    window.location.hash = '#/settings/github';
    render(<App api={createMockApi({ github: { connected: false } })} mock />);
    expect((await screen.findByTestId('github-account')).textContent).toContain('Not connected');
    expect(screen.getAllByText('gh auth login').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('Token'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/doesn't look like a GitHub token/);
    fireEvent.change(screen.getByLabelText('Token'), { target: { value: `ghp_${'x'.repeat(36)}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Save token' }));
    expect(await screen.findByText('Personal access token')).toBeTruthy();
  });
});

describe('Settings › Systems', () => {
  it('lists the systems with health, and adds and clones a repo with progress', async () => {
    window.location.hash = '#/settings/systems';
    render(<App api={createMockApi({ github: { cloneStepMs: 5 } })} mock />);
    const systems = await screen.findByTestId('systems');
    const admin = await within(systems).findByText('legacy-admin');
    const adminRow = admin.closest('li') as HTMLElement;
    expect(within(adminRow).getByText('Not registered in worca.')).toBeTruthy();

    const picker = screen.getByTestId('repo-picker');
    expect(within(picker).queryByText('pvs/old-site')).toBeNull(); // archived repos hide behind the toggle
    fireEvent.click(within(picker).getByRole('button', { name: 'Show archived' }));
    const archivedRow = within(picker).getByText('pvs/old-site').closest('li') as HTMLElement;
    expect((within(archivedRow).getByRole('button', { name: 'Add pvs/old-site' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.change(within(picker).getByLabelText('Search repos'), { target: { value: 'widgets' } });
    fireEvent.click(within(picker).getByRole('button', { name: 'Add pvs/booking-widgets' }));
    const added = await within(systems).findByText('booking-widgets');
    const row = added.closest('li') as HTMLElement;
    expect(within(row).getByText(/No local copy yet/)).toBeTruthy();
    expect(within(picker).getByText('Added')).toBeTruthy();

    fireEvent.click(within(row).getByRole('button', { name: 'Clone' }));
    expect(await within(row).findByRole('progressbar')).toBeTruthy();
    await waitFor(() => expect(within(row).getByTestId('health').dataset.ready).toBe('true'), { timeout: 3000 });
    expect(within(row).getByText(/worca project pvs-booking-widgets/)).toBeTruthy();
  });

  it('refuses to remove a system tickets use, with the reason', async () => {
    window.location.hash = '#/settings/systems';
    render(<App api={createMockApi()} mock />);
    const web = (await screen.findByText('travelmc-web')).closest('li') as HTMLElement;
    fireEvent.click(within(web).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText(/Tickets still use this system/)).toBeTruthy();
  });
});
