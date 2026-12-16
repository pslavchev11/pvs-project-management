import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import electronPath from 'electron';

const ROOT = path.resolve(import.meta.dirname, '..');

/** The env every launch gets: its own userData, so tests never touch (or lock against) a real PPM. */
const envFor = (userData: string): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RENDERER_URL;
  env.PPM_USER_DATA_DIR = userData;
  return env;
};

async function launch(userData: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ args: [ROOT], cwd: ROOT, env: envFor(userData) });
  const page = await app.firstWindow();
  await expect(page.getByTestId('topbar')).toBeVisible();
  return { app, page };
}

let userData: string;
test.beforeEach(() => {
  // A path with a space, like most Windows profile folders.
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm e2e-'));
});
test.afterEach(() => {
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('opens one window with the top bar, title PPM and a locked-down page', async () => {
  const { app, page } = await launch(userData);
  try {
    await expect(page).toHaveTitle('PPM');
    expect(app.windows()).toHaveLength(1);
    await expect(page.getByRole('navigation').getByRole('link')).toHaveText([
      'My tickets',
      'All tickets',
      'Board',
      'Workflow',
    ]);
    await expect(page.getByRole('button', { name: 'New ticket' })).toBeVisible();
    await expect(page.getByTestId('mock-banner')).toHaveCount(0);

    const surface = await page.evaluate(() => ({
      require: typeof (globalThis as { require?: unknown }).require,
      process: typeof (globalThis as { process?: unknown }).process,
      // biome-ignore lint/style/noNonNullAssertion: the preload ran, asserted below
      ppmKeys: Object.keys(window.ppm!),
    }));
    expect(surface).toEqual({ require: 'undefined', process: 'undefined', ppmKeys: ['invoke', 'on'] });
  } finally {
    await app.close();
  }
});

test('IPC answers Result objects and validates input', async () => {
  const { app, page } = await launch(userData);
  try {
    const answers = await page.evaluate(async () => {
      // biome-ignore lint/style/noNonNullAssertion: Electron page
      const ppm = window.ppm!;
      return {
        info: await ppm.invoke('app.getInfo', null),
        bad: await ppm.invoke('settings.set', { key: 'Not A Key', value: 1 }),
        unknown: await ppm.invoke('nope.nothing', null).catch((e: Error) => `rejected: ${e.message}`),
      };
    });
    expect(answers.info).toMatchObject({ ok: true, value: { name: 'ppm', runtime: 'electron' } });
    expect(answers.bad).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(String(answers.unknown)).toContain('rejected');
  } finally {
    await app.close();
  }
});

test('Settings page shows tools.check for git, gh, worca, claude and node', async () => {
  const { app, page } = await launch(userData);
  try {
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    const rows = page.getByTestId('tools').locator('tbody tr');
    await expect(rows).toHaveCount(5);
    for (const name of ['git', 'gh', 'worca', 'claude', 'node']) {
      const status = page.locator(`tr[data-tool="${name}"] [data-status]`);
      await expect(status).toHaveAttribute('data-status', /^(ok|missing|too-old|error)$/);
    }
    await expect(page.getByTestId('about')).toContainText(userData);
  } finally {
    await app.close();
  }
});

test('a setting and the language survive a restart; the DB lives in userData', async () => {
  let { app, page } = await launch(userData);
  try {
    const written = await page.evaluate(() =>
      // biome-ignore lint/style/noNonNullAssertion: Electron page
      window.ppm!.invoke('settings.set', { key: 'e2e.probe', value: { n: 42, s: 'ok' } }),
    );
    expect(written).toMatchObject({ ok: true });
    await page.getByRole('button', { name: 'bg', exact: true }).click();
    await expect(page.getByRole('navigation').getByRole('link')).toHaveText([
      'Моите тикети',
      'Всички тикети',
      'Табло',
      'Работен процес',
    ]);
  } finally {
    await app.close();
  }
  expect(fs.existsSync(path.join(userData, 'ppm.db'))).toBe(true);

  ({ app, page } = await launch(userData));
  try {
    // biome-ignore lint/style/noNonNullAssertion: Electron page
    const read = await page.evaluate(() => window.ppm!.invoke('settings.get', { key: 'e2e.probe' }));
    expect(read).toEqual({ ok: true, value: { key: 'e2e.probe', found: true, value: { n: 42, s: 'ok' } } });
    await expect(page.getByRole('navigation').getByRole('link').nth(2)).toHaveText('Табло');
  } finally {
    await app.close();
  }
});

test('a second launch hands over to the first window and exits', async () => {
  const { app } = await launch(userData);
  try {
    const second = spawn(electronPath as unknown as string, [ROOT], { cwd: ROOT, env: envFor(userData) });
    const code = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        second.kill();
        reject(new Error('second instance did not exit within 20 s'));
      }, 20_000);
      second.on('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    expect(code).toBe(0);
    expect(app.windows()).toHaveLength(1);
  } finally {
    await app.close();
  }
});

test('navigation away from the app is blocked', async () => {
  const { app, page } = await launch(userData);
  try {
    const before = page.url();
    await page.evaluate(() => {
      window.location.href = 'https://example.com/';
    });
    await page.waitForTimeout(500);
    expect(page.url()).toBe(before);
  } finally {
    await app.close();
  }
});
