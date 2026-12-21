import { defineConfig } from '@playwright/test';

const WEB_URL = 'http://localhost:5173';

/**
 * Two projects:
 * - `electron`: the built app (`npm run test:e2e` builds first); each test launches it with its own userData.
 * - `web`: tests tagged @web drive the renderer in Chromium on the in-memory mock (`npm run dev:web`, started here).
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'electron', grepInvert: /@web/ },
    {
      name: 'web',
      grep: /@web/,
      use: { browserName: 'chromium', baseURL: WEB_URL, viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: {
    command: 'npm run dev:web',
    url: WEB_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
