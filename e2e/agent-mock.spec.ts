/**
 * The agent bridge against the real `worca ui`, in worca's own mock mode: no tokens, no GitHub. Everything lives in a
 * temp folder: PPM's data, worca's home, the clone and its origin (a bare repo next to it), and an empty gh config, so
 * neither your worca nor your GitHub sign-in is touched. Skipped where worca is not installed.
 *
 * worca's mock does the whole run (question, plan, code, review, commit) but opens no pull request, so the ticket
 * ends in Needs human with "Finished without a pull request": the last thing PPM can see without GitHub.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..');
const worcaCli = (args: string[], env: NodeJS.ProcessEnv) =>
  // worca is a .cmd shim on Windows, which only a shell can run. The arguments are fixed words.
  spawnSync(['worca', ...args].join(' '), { env, encoding: 'utf8', shell: true, windowsHide: true, timeout: 30_000 });

const installed = worcaCli(['--version'], process.env).status === 0;

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm agent e2e-'));
  const at = (name: string) => path.join(dir, name);
  for (const d of ['home', 'gh', 'data']) fs.mkdirSync(at(d));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  for (const k of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'GH_TOKEN', 'GITHUB_TOKEN']) delete env[k];
  Object.assign(env, {
    PPM_USER_DATA_DIR: at('data'),
    WORCA_HOME: at('home'),
    HOME: at('home'),
    USERPROFILE: at('home'),
    GH_CONFIG_DIR: at('gh'),
    WORCA_MOCK: '1',
    WORCA_UPDATE_DRY_RUN: '1',
  });

  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, stdio: 'pipe' });
  git(dir, 'init', '--bare', '--initial-branch=main', at('origin.git'));
  git(dir, 'init', '--initial-branch=main', at('clone'));
  git(at('clone'), 'config', 'user.name', 'PPM e2e');
  git(at('clone'), 'config', 'user.email', 'e2e@example.invalid');
  git(at('clone'), 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(at('clone'), 'README.md'), '# e2e\n');
  git(at('clone'), 'add', '.');
  git(at('clone'), 'commit', '-m', 'initial commit');
  git(at('clone'), 'remote', 'add', 'origin', at('origin.git'));
  git(at('clone'), 'push', '-u', 'origin', 'main');
  return { dir, env, clone: at('clone'), db: path.join(at('data'), 'ppm.db') };
}

type Sandbox = ReturnType<typeof sandbox>;

async function launch(box: Sandbox): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ args: [ROOT], cwd: ROOT, env: box.env });
  const page = await app.firstWindow();
  await expect(page.getByTestId('topbar')).toBeVisible();
  return { app, page };
}

/** Quit PPM. Not `app.close()`: that waits for the app's output to end, and the worca it started still holds it. */
async function quit(app: ElectronApplication): Promise<void> {
  const child = app.process();
  if (child.exitCode !== null) return;
  const gone = new Promise((done) => child.once('exit', done));
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await gone;
}

const invoke = <T>(page: Page, channel: string, input: unknown) =>
  page.evaluate(
    async ([c, i]) => {
      // biome-ignore lint/suspicious/noExplicitAny: any channel, by name
      const r = await (window.ppm as any).invoke(c, i);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return r.value;
    },
    [channel, input] as const,
  ) as Promise<T>;

test('a ticket runs on the real worca: asks, survives a restart of PPM, is answered, and ends with a person', async () => {
  test.skip(!installed, 'worca is not installed');
  test.setTimeout(120_000);
  const box = sandbox();
  let open: ElectronApplication | null = null;
  try {
    let { app, page } = await launch(box);
    open = app;
    const [space] = await invoke<{ id: string }[]>(page, 'spaces.list', null);
    if (!space) throw new Error('no space');
    // A system that has passed its checks: adding one for real needs GitHub.
    const db = new DatabaseSync(box.db);
    db.prepare(
      `INSERT INTO github_repos (id, full_name, owner, name, private, fork, archived, can_push, default_branch, html_url, fetched_at)
       VALUES (1, 'you/demo', 'you', 'demo', 0, 0, 0, 1, 'main', 'https://github.com/you/demo', ?)`,
    ).run(new Date().toISOString());
    db.prepare(
      `INSERT INTO systems (id, space_id, name, created_at, github_repo_id, full_name, local_path, clone_state, health_json)
       VALUES ('sys', ?, 'demo', ?, 1, 'you/demo', ?, 'ready', ?)`,
    ).run(
      space.id,
      new Date().toISOString(),
      box.clone,
      JSON.stringify({ ready: true, reasons: [], checkedAt: new Date().toISOString() }),
    );
    db.close();
    await invoke(page, 'settings.set', { key: 'agents.mockMode', value: true });
    const ticket = await invoke<{ id: string; key: string }>(page, 'tickets.create', {
      spaceId: space.id,
      title: 'Add a health endpoint',
      type: 'feature',
      route: 'agent',
      systemId: 'sys',
    });
    await invoke(page, 'tickets.transition', { id: ticket.id, action: 'approve', expectedVersion: 0 });
    await invoke(page, 'tickets.transition', { id: ticket.id, action: 'mark_ready', expectedVersion: 1 });

    const card = () => page.locator(`[data-ticket-key="${ticket.key}"][tabindex]`);
    await card().click();
    await page.getByRole('button', { name: 'Start the agent' }).click();
    const form = () => page.getByTestId('clarify-form');
    await expect(form()).toBeVisible({ timeout: 60_000 });
    await expect(card()).toHaveAttribute('data-status', 'needs_human');

    // PPM goes away while worca waits; the question is still there afterwards, on the same run.
    await quit(app);
    ({ app, page } = await launch(box));
    open = app;
    await expect(card()).toHaveAttribute('data-status', 'needs_human');
    await card().click();
    await expect(form()).toBeVisible();
    for (const q of await form().getByRole('group').all()) {
      if ((await q.getByRole('radio', { checked: true }).count()) === 0) await q.getByRole('radio').first().check();
    }
    await form().getByRole('button', { name: 'Send answer' }).click();
    await expect(form()).toHaveCount(0);

    const panel = page.getByTestId('agent-panel');
    await expect(panel).toContainText('Finished without a pull request', { timeout: 60_000 });
    await expect(card()).toHaveAttribute('data-status', 'needs_human');
    const runs = await invoke<{ attempt: number; mock: boolean; branch: string | null }[]>(page, 'agents.runs', {
      ticketId: ticket.id,
    });
    expect(runs).toMatchObject([{ attempt: 1, mock: true, branch: expect.any(String) }]);
    const actions = (await invoke<{ action: string }[]>(page, 'tickets.events', { id: ticket.id })).map(
      (e) => e.action,
    );
    expect(actions.slice(3)).toEqual(['agent_starts', 'stuck_ask_human', 'agent_answered', 'stuck_ask_human']);
  } finally {
    if (open) await quit(open);
    // Only the worca of this sandbox: `ui stop` reads the pid from its own home.
    if (installed) worcaCli(['ui', 'stop'], box.env);
    fs.rmSync(box.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
