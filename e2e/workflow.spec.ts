/** The Workflow page in a real browser: what jsdom cannot see, i.e. that nothing overlaps, and the keyboard. */
import { expect, type Page, test } from '@playwright/test';

const box = (page: Page, id: string) => page.locator(`[data-box="${id}"]`);
const count = (page: Page, id: string) => box(page, id).getByTestId('box-count');

/** Boxes, labels and area titles that touch, are outside the canvas, or have text that does not fit. */
const clashes = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('.react-flow')?.getBoundingClientRect() as DOMRect;
    const items = [
      ...document.querySelectorAll<HTMLElement>('.react-flow [data-box], .react-flow [data-edge], [data-area] p'),
    ].map((e) => ({ name: e.dataset.box ?? e.dataset.edge ?? 'area title', r: e.getBoundingClientRect() }));
    const out: string[] = [];
    for (const text of document.querySelectorAll<HTMLElement>(
      '.react-flow [data-box] *, .react-flow [data-edge] > span',
    )) {
      const spills = text.scrollWidth > text.clientWidth + 1 && getComputedStyle(text).display !== 'inline';
      if (spills && !text.closest('svg')) out.push(`"${text.textContent}" does not fit`);
    }
    items.forEach(({ name, r }, i) => {
      if (r.left < canvas.left || r.right > canvas.right || r.top < canvas.top || r.bottom > canvas.bottom) {
        out.push(`${name} is outside`);
      }
      for (const other of items.slice(i + 1)) {
        const o = other.r;
        const x = Math.min(r.right, o.right) - Math.max(r.left, o.left);
        const y = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
        if (x > 0.5 && y > 0.5) out.push(`${name} × ${other.name}`);
      }
    });
    return out;
  });

test.describe('workflow page on the mock @web', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/#/workflow');
    await expect(count(page, 'submitted')).toHaveText('1');
  });

  test('shows all of it at 1280 × 800 without overlaps, in both languages and themes', async ({ page }) => {
    await expect(page.locator('[data-box]')).toHaveCount(11);
    await expect(page.locator('.react-flow [data-edge]')).toHaveCount(24);
    await expect(page.locator('[data-line]')).toHaveCount(24);
    expect(await clashes(page)).toEqual([]);
    await page.getByRole('radio', { name: 'BG' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Работен процес');
    expect(await clashes(page)).toEqual([]);
    await page.getByTestId('theme-toggle').click();
    expect(await clashes(page)).toEqual([]);
  });

  test('a new ticket raises Submitted within a second, without a reload', async ({ page }) => {
    await page.getByRole('button', { name: 'New ticket' }).click();
    const dialog = page.getByRole('dialog', { name: 'New ticket' });
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Count me');
    await dialog.getByRole('button', { name: 'Create ticket' }).click();
    await expect(count(page, 'submitted')).toHaveText('2', { timeout: 1500 });
  });

  test('works from the keyboard: Tab reaches every box and arrow, Enter opens them', async ({ page }) => {
    await page.getByRole('radio', { name: 'Admin' }).focus();
    const reached = new Set<string>();
    for (let i = 0; i < 45; i++) {
      await page.keyboard.press('Tab');
      const id = await page.evaluate(() => {
        const e = document.activeElement as HTMLElement | null;
        return e?.dataset.box ?? e?.dataset.edge ?? null;
      });
      if (id) reached.add(id);
    }
    expect(reached.size).toBe(11 + 24);

    await page.locator('.react-flow [data-edge="merge_pr:in_review->done"]').focus();
    await page.keyboard.press('Enter');
    const details = page.getByRole('dialog', { name: 'Merge' });
    await expect(details).toContainText('a pull request is open');
    await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(page.locator('.react-flow [data-edge="merge_pr:in_review->done"]')).toBeFocused();

    await box(page, 'needs_human').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/tickets\/all\?status=needs_human$/);
    await expect(page.getByRole('combobox', { name: 'Status: Needs human' })).toBeVisible();
  });

  test('a mouse click on a box opens its tickets', async ({ page }) => {
    const r = await box(page, 'backlog').boundingBox();
    if (!r) throw new Error('no box');
    // At the coordinates, as a person does it: whatever lies there gets the click.
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    await expect(page).toHaveURL(/#\/tickets\/all\?status=backlog$/);
  });

  test('a resize refits the diagram, but not once the user has zoomed', async ({ page }) => {
    const viewport = page.locator('.react-flow__viewport');
    const transform = () => viewport.evaluate((e) => (e as HTMLElement).style.transform);
    const resize = async (height: number) => {
      await page.setViewportSize({ width: 1280, height });
      // Two frames: the resize observer has run by then.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    };
    const fitted = await transform();
    await resize(700);
    await expect.poll(transform).not.toBe(fitted);

    const before = await transform();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(transform).not.toBe(before);
    const zoomed = await transform();
    await resize(690);
    expect(await transform()).toBe(zoomed);

    await page.getByRole('button', { name: 'Fit' }).click();
    const refitted = await transform();
    expect(refitted).not.toBe(zoomed);
    await resize(800);
    await expect.poll(transform).toBe(fitted);
  });

  test('a click on the line itself opens the move too', async ({ page }) => {
    const line = page.locator('[data-line="rework:needs_human->needs_info"] path').first();
    const r = await line.boundingBox();
    if (!r) throw new Error('no line');
    await page.mouse.click(r.x + r.width * 0.75, r.y + r.height / 2);
    await expect(page.getByRole('dialog', { name: 'Rework' })).toBeVisible();

    // Another arrow while that one is open: the details change over.
    await page.locator('.react-flow [data-edge="retry:needs_human->ready@agent"]').click();
    await expect(page.getByRole('dialog', { name: 'Retry' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    // Its own label closes it again.
    await page.locator('.react-flow [data-edge="retry:needs_human->ready@agent"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Escape ends a walkthrough, also from a button with a tooltip', async ({ page }) => {
    await page.getByRole('button', { name: 'Agent route' }).click();
    const pause = page.getByRole('button', { name: 'Pause' });
    await pause.focus();
    await expect(page.getByTestId('walkthrough-caption')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('walkthrough-caption')).toBeHidden();
  });

  test('a small window can pan, and Tab brings what is out of sight into view', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 560 });
    const done = box(page, 'done');
    const visible = () =>
      done.evaluate((e) => {
        const c = e.closest('.react-flow')?.getBoundingClientRect() as DOMRect;
        const r = e.getBoundingClientRect();
        return r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom;
      });
    await expect.poll(visible).toBe(false);
    await box(page, 'in_review').focus();
    await page.keyboard.press('Tab');
    await expect(done).toBeFocused();
    await expect.poll(visible).toBe(true);
  });
});
