/**
 * The board end to end. Tests tagged @web run in Chromium against `npm run dev:web` (the in-memory mock, which runs
 * the same workflow engine as main); the last one is an Electron smoke test against the built app and its SQLite.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';

const card = (page: Page, key: string) => page.locator(`[data-ticket-key="${key}"][tabindex]`);
const column = (page: Page, status: string) => page.locator(`[data-column="${status}"]`);

/** The board scrolls sideways (eight columns are wider than 1280px): bring both ends of a drag into view. */
async function reveal(page: Page, ...els: Locator[]) {
  const boxes = await Promise.all(els.map((e) => e.boundingBox()));
  const left = Math.min(...boxes.map((b) => b?.x ?? 0));
  await page.getByTestId('board').evaluate((board, x) => board.scrollBy({ left: x - 24 }), left);
}

/** Drag a card by pointer onto a column (or a spot inside it), the way a person does: press, nudge, move, release. */
async function drag(page: Page, from: Locator, to: Locator, offsetY = 80) {
  await reveal(page, from, to);
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('drag: element not visible');
  await page.mouse.move(a.x + 40, a.y + 20);
  await page.mouse.down();
  await page.mouse.move(a.x + 50, a.y + 32, { steps: 4 });
  await page.mouse.move(b.x + 100, b.y + offsetY, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}

/** Call the mock API the page runs on, as "someone else" would (plan 7: the agent bridge). */
const mock = <T>(page: Page, channel: string, input: unknown) =>
  page.evaluate(
    async ([c, i]) => {
      type R = { ok: boolean; value?: unknown; error?: unknown };
      const api = (window as unknown as { __ppmMock: { invoke(c: string, i: unknown): Promise<R> } }).__ppmMock;
      const r = await api.invoke(c as string, i);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return r.value;
    },
    [channel, input] as const,
  ) as Promise<T>;

test.describe('board on the mock @web', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/#/board');
    await expect(card(page, 'TRV-1')).toBeVisible();
  });

  test('create a ticket and drag it Submitted → Done; the history lists every step with role A', async ({ page }) => {
    await page.getByRole('button', { name: 'New ticket' }).click();
    const dialog = page.getByRole('dialog', { name: 'New ticket' });
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Write the release notes');
    await dialog.getByRole('radio', { name: 'A person' }).click();
    await dialog.getByRole('button', { name: 'Create ticket' }).click();
    await expect(card(page, 'TRV-7')).toHaveAttribute('data-status', 'submitted');

    for (const status of ['backlog', 'ready', 'in_progress', 'in_review', 'done']) {
      await drag(page, card(page, 'TRV-7'), column(page, status), 300);
      await expect(card(page, 'TRV-7')).toHaveAttribute('data-status', status);
    }

    await card(page, 'TRV-7').click();
    const history = page.getByRole('dialog').getByTestId('history');
    await expect(history.locator('li')).toHaveCount(6);
    await expect(history.locator('li').filter({ hasText: 'by You as approver' })).toHaveCount(5);
  });

  test('dragging an agent-route card from Backlog dims every column but Needs info and Ready, with the reason', async ({
    page,
  }) => {
    const t = await mock<{ id: string; key: string }>(page, 'tickets.create', {
      spaceId: 'space-trv',
      title: 'Agent card',
      type: 'chore',
      route: 'agent',
      systemId: 'system-travelmc-web',
    });
    await mock(page, 'tickets.transition', { id: t.id, action: 'approve', expectedVersion: 0 });
    await expect(card(page, t.key)).toHaveAttribute('data-status', 'backlog');

    await reveal(page, card(page, t.key), column(page, 'in_progress'));
    const box = await card(page, t.key).boundingBox();
    if (!box) throw new Error('no card');
    await page.mouse.move(box.x + 40, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 50, box.y + 35, { steps: 4 });
    await expect(page.getByTestId('board')).toHaveAttribute('data-dragging', 'true');
    for (const s of ['submitted', 'in_progress', 'needs_human', 'in_review', 'done']) {
      await expect(column(page, s)).toHaveAttribute('data-dimmed', 'true');
    }
    for (const s of ['needs_info', 'ready', 'backlog']) {
      await expect(column(page, s)).not.toHaveAttribute('data-dimmed', 'true');
    }
    // Hover a dimmed column: the reason shows.
    const target = await column(page, 'in_progress').boundingBox();
    if (!target) throw new Error('no In progress column');
    await page.mouse.move(target.x + 100, target.y + 300, { steps: 10 });
    const reason = column(page, 'in_progress').getByRole('tooltip');
    await expect(reason).toBeVisible();
    await expect(reason).toHaveText('Backlog → In progress is not a step in the workflow.');
    await page.keyboard.press('Escape');
    await page.mouse.up();
  });

  test('dropping on Needs info asks a question; blank or whitespace-only cannot be sent', async ({ page }) => {
    await drag(page, card(page, 'TRV-1'), column(page, 'needs_info'));
    const dialog = page.getByRole('dialog', { name: 'Ask for information' });
    const ask = dialog.getByRole('button', { name: 'Ask' });
    await expect(ask).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByRole('textbox').fill('   ');
    await ask.click({ force: true });
    await expect(dialog).toBeVisible();
    await expect(card(page, 'TRV-1')).toHaveAttribute('data-status', 'submitted');
    await dialog.getByRole('textbox').fill('Which browsers?');
    await ask.click();
    await expect(card(page, 'TRV-1')).toHaveAttribute('data-status', 'needs_info');
  });

  test('a change during the drag: the drop says "Changed while you were dragging" and the card stays where the server has it', async ({
    page,
  }) => {
    const before = await mock<{ ticket: { id: string; version: number } }>(page, 'tickets.get', { id: 'ticket-1' });
    const box = await card(page, 'TRV-1').boundingBox();
    const target = await column(page, 'backlog').boundingBox();
    if (!box || !target) throw new Error('no card');
    await page.mouse.move(box.x + 40, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 50, box.y + 35, { steps: 4 });
    // Someone else edits the ticket while it is held: tickets.changed with a higher version reaches the board.
    await mock(page, 'tickets.update', {
      id: 'ticket-1',
      expectedVersion: before.ticket.version,
      patch: { title: 'Search results flicker on scroll (Safari)' },
    });
    await page.mouse.move(target.x + 100, target.y + 300, { steps: 12 });
    await page.mouse.up();
    await expect(page.getByText('Changed while you were dragging', { exact: true })).toBeVisible();
    await expect(card(page, 'TRV-1')).toHaveAttribute('data-status', 'submitted');
    await expect(card(page, 'TRV-1')).toContainText('(Safari)');
  });

  test('every board action works from the keyboard: Tab to a card, M, pick a column, confirm', async ({ page }) => {
    // Tab from the top of the page until the first card has focus.
    await page.locator('body').click({ position: { x: 5, y: 790 } });
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      if ((await page.evaluate(() => document.activeElement?.getAttribute('data-ticket-key'))) === 'TRV-1') break;
    }
    await expect(card(page, 'TRV-1')).toBeFocused();

    // Submitted → Needs info: M, arrow to the item, Enter, type the question, confirm.
    await page.keyboard.press('m');
    const menu = page.getByRole('menu', { name: 'Move TRV-1 to' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: /Needs info/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Which browsers?');
    await page.keyboard.press('Control+Enter');
    await expect(card(page, 'TRV-1')).toHaveAttribute('data-status', 'needs_info');
    await expect(card(page, 'TRV-1')).toBeFocused();

    // Needs info → Submitted (answer), then Submitted → Backlog (approve), keyboard only.
    await page.keyboard.press('m');
    // The menu lists the moves once the ticket's actions have loaded.
    await expect(page.getByRole('menuitem', { name: /Submitted/ })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: /Submitted/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog').getByRole('textbox')).toBeFocused();
    await page.keyboard.type('Chrome and Safari');
    await page.keyboard.press('Control+Enter');
    await expect(card(page, 'TRV-1')).toHaveAttribute('data-status', 'submitted');
    await expect(card(page, 'TRV-1')).toBeFocused();
    await page.keyboard.press('m');
    await expect(page.getByRole('menuitem', { name: /Backlog/ })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: /Backlog/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(card(page, 'TRV-1')).toHaveAttribute('data-status', 'backlog');

    // Enter opens the drawer; Escape closes it and focus comes back to the card.
    await card(page, 'TRV-1').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(card(page, 'TRV-1')).toBeFocused();
  });

  test('filters survive a reload, and Mine shows only my tickets', async ({ page }) => {
    await page.getByRole('combobox', { name: /Type/ }).click();
    await page.getByRole('option', { name: 'Bug' }).click();
    await expect(page).toHaveURL(/type=bug/);
    await expect(card(page, 'TRV-2')).toHaveCount(0);
    await page.getByRole('button', { name: 'Mine' }).click();
    await expect(page).toHaveURL(/mine=1/);
    await page.reload();
    await expect(card(page, 'TRV-1')).toBeVisible();
    await expect(card(page, 'TRV-2')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Mine' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('BG and light theme at 1280 × 800: no column count is clipped', async ({ page }) => {
    await page.getByRole('radio', { name: 'BG', exact: true }).click();
    await page.getByTestId('theme-toggle').click();
    const clipped = await page.evaluate(
      () =>
        [...document.querySelectorAll<HTMLElement>('[data-testid="column-count"]')].filter(
          (el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().width < 16,
        ).length,
    );
    expect(clipped).toBe(0);
  });
});

// --- Electron -----------------------------------------------------------------------------------------------------

const ROOT = path.resolve(import.meta.dirname, '..');

async function launch(userData: string): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RENDERER_URL;
  env.PPM_USER_DATA_DIR = userData;
  const app = await _electron.launch({ args: [ROOT], cwd: ROOT, env });
  const page = await app.firstWindow();
  await expect(page.getByTestId('topbar')).toBeVisible();
  return { app, page };
}

test('Electron: first run makes a Default space, and reordering 3 Backlog cards survives a restart', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm e2e-'));
  try {
    let { app, page } = await launch(userData);
    try {
      await expect(page.getByRole('button', { name: 'Space: Default' })).toBeVisible();
      await page.evaluate(async () => {
        // biome-ignore lint/style/noNonNullAssertion: Electron page
        const ppm = window.ppm!;
        type R<T> = { ok: true; value: T } | { ok: false; error: unknown };
        const must = <T>(r: unknown): T => {
          const x = r as R<T>;
          if (!x.ok) throw new Error(JSON.stringify(x.error));
          return x.value;
        };
        const [space] = must<{ id: string }[]>(await ppm.invoke('spaces.list', null));
        for (const title of ['A', 'B', 'C']) {
          const t = must<{ id: string }>(
            await ppm.invoke('tickets.create', { spaceId: space?.id, title, type: 'chore', route: 'person' }),
          );
          must(await ppm.invoke('tickets.transition', { id: t.id, action: 'approve', expectedVersion: 0 }));
        }
      });
      const backlog = () =>
        page
          .locator('[data-column="backlog"] [data-ticket-key][tabindex]')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-ticket-key')));
      // A, B, C are DEF-1, DEF-2, DEF-3. Move C to the top, then A to the bottom: C, B, A.
      await expect.poll(backlog).toEqual(['DEF-1', 'DEF-2', 'DEF-3']);
      await drag(page, card(page, 'DEF-3'), card(page, 'DEF-1'), 10);
      await expect.poll(backlog).toEqual(['DEF-3', 'DEF-1', 'DEF-2']);
      await drag(page, card(page, 'DEF-1'), column(page, 'backlog'), 400);
      await expect.poll(backlog).toEqual(['DEF-3', 'DEF-2', 'DEF-1']);
    } finally {
      await app.close();
    }
    ({ app, page } = await launch(userData));
    try {
      await expect
        .poll(() =>
          page
            .locator('[data-column="backlog"] [data-ticket-key][tabindex]')
            .evaluateAll((els) => els.map((e) => e.getAttribute('data-ticket-key'))),
        )
        .toEqual(['DEF-3', 'DEF-2', 'DEF-1']);
    } finally {
      await app.close();
    }
  } finally {
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
