import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Notification,
  nativeTheme,
  powerMonitor,
  safeStorage,
  session,
  shell,
  webContents,
} from 'electron';
import icon from '../../resources/icon.png?asset';
import {
  readMaxConcurrent,
  SETTING_DELETE_BRANCH,
  SETTING_KEEP_WORCA,
  SETTING_MAX_CONCURRENT,
  SETTING_MOCK_MODE,
} from '../shared/agents';
import type { AppInfo, PpmHandlers, Ticket, ToolsReport } from '../shared/api';
import {
  BOOT_CHANNEL,
  type BootInfo,
  DEFAULT_THEME_PREFERENCE,
  isThemePreference,
  PAGE_BACKGROUND,
  resolveTheme,
  SETTING_THEME,
  type ThemePreference,
} from '../shared/theme';
import { runContext, ticketPr } from './agents/pull-requests';
import { createAgentRunsRepo } from './agents/repo';
import { type AgentService, createAgentService } from './agents/service';
import { DB_FILE_NAME, openDatabase } from './db/client';
import { createSettingsStore } from './db/settings';
import { toolRunner } from './env/run';
import { loadShellPath } from './env/shell-path';
import { checkTools } from './env/tools';
import { createEventBus } from './events/bus';
import { EtagCache } from './github/client';
import { createRepoCache } from './github/repos';
import { createGitHubService } from './github/service';
import { createPatStore, createTokenProvider } from './github/token';
import { createAgentHandlers } from './ipc/handlers/agents';
import { createGitHubHandlers } from './ipc/handlers/github';
import { createSettingsHandlers } from './ipc/handlers/settings';
import { createSystemHandlers } from './ipc/handlers/system';
import { createSystemsHandlers } from './ipc/handlers/systems';
import { createTicketHandlers } from './ipc/handlers/tickets';
import { registerIpc } from './ipc/register';
import { createLogger } from './log';
import { createNotifier } from './notify';
import { createAppUrlCheck, isAllowedExternalUrl } from './security';
import { createSshHostResolver, samePath, workTreeRoot } from './systems/git';
import { workflowSystem } from './systems/rows';
import { createSystemService } from './systems/service';
import { createTicketService } from './tickets/service';
import { createWorcaCli } from './worca/cli';
import { createWorcaClient } from './worca/client';
import { createWorcaSocket } from './worca/socket';
import { createWorcaSupervisor, worcaEnv } from './worca/supervisor';

/** Decides the userData folder (DB, logs, single-instance lock). Do not change it once users have data. */
export const APP_ID = 'com.pvs.ppm';
const WINDOW_TITLE = 'PPM';

// --- identity and single instance: before anything touches userData ---------------------------------------------

app.setPath('userData', process.env.PPM_USER_DATA_DIR || path.join(app.getPath('appData'), APP_ID));
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

// A second PPM would read the same worca events and could start the same ticket twice. The second launch
// hands over to the first and exits.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  start();
}

function start(): void {
  const userData = app.getPath('userData');
  const logDir = path.join(userData, 'logs');
  const log = createLogger({ dir: logDir, echo: !app.isPackaged });
  log.info(`PPM ${app.getVersion()} starting`, { userData, electron: process.versions.electron });

  app.enableSandbox();

  const rendererDir = path.join(import.meta.dirname, '../renderer');
  const indexHtmlPath = path.join(rendererDir, 'index.html');
  const devServerUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;
  const isAppUrl = createAppUrlCheck({ devServerUrl, indexHtmlPath });

  let mainWindow: BrowserWindow | null = null;
  // Replaced once the database is open; until then every window starts on the default.
  let themePreference = (): ThemePreference => DEFAULT_THEME_PREFERENCE;
  const pageBackground = () => PAGE_BACKGROUND[resolveTheme(themePreference(), !nativeTheme.shouldUseDarkColors)];
  /** Keeps the native background (shown while resizing) on the current theme. */
  const syncWindowBackgrounds = () => {
    const color = pageBackground();
    for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(color);
  };

  const openExternal = (url: string): boolean => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
      return true;
    }
    log.warn(`blocked external link ${url}`);
    return false;
  };

  // --- navigation guards for every webContents, present and future -----------------------------------------------

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (isAppUrl(url)) return;
      event.preventDefault();
      openExternal(url);
    });
    contents.on('will-redirect', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  const createWindow = () => {
    const win = new BrowserWindow({
      title: WINDOW_TITLE,
      width: 1280,
      height: 820,
      minWidth: 900,
      minHeight: 600,
      show: false,
      // The page's own background, so nothing flashes before the first paint.
      backgroundColor: pageBackground(),
      autoHideMenuBar: true,
      // macOS takes the Dock icon from the app bundle, not from the window.
      ...(process.platform !== 'darwin' ? { icon } : {}),
      webPreferences: {
        preload: path.join(import.meta.dirname, '../preload/index.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: false,
      },
    });
    win.on('page-title-updated', (event) => event.preventDefault());
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => {
      if (mainWindow === win) mainWindow = null;
    });
    if (devServerUrl) void win.loadURL(devServerUrl);
    else void win.loadFile(indexHtmlPath);
    mainWindow = win;
    return win;
  };

  // --- ready: PATH, DB, IPC (once), then the window ------------------------------------------------------------

  app
    .whenReady()
    .then(async () => {
      // Deny every permission prompt (camera, notifications, …) until a plan needs one.
      session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

      const shellPath = await loadShellPath();
      log.info('shell PATH', shellPath);

      const dbFile = path.join(userData, DB_FILE_NAME);
      const { db, migrations } = openDatabase(dbFile);
      log.info('database open', { file: dbFile, ...migrations });

      const bus = createEventBus({ targets: () => webContents.getAllWebContents(), log });

      const appInfo = (): AppInfo => ({
        name: 'ppm',
        productName: app.getName(),
        version: app.getVersion(),
        runtime: 'electron',
        versions: {
          electron: process.versions.electron,
          chrome: process.versions.chrome,
          node: process.versions.node,
        },
        platform: process.platform,
        arch: process.arch,
        isPackaged: app.isPackaged,
        paths: { userData, db: dbFile, logs: logDir },
      });

      const store = createSettingsStore(db);
      let agents: AgentService | null = null;
      themePreference = () => {
        // Never throws: a bad stored value or a DB error falls back to the default theme.
        try {
          const { value } = store.get(SETTING_THEME);
          return isThemePreference(value) ? value : DEFAULT_THEME_PREFERENCE;
        } catch (e) {
          log.warn('could not read the theme setting; using the default', e);
          return DEFAULT_THEME_PREFERENCE;
        }
      };
      // A theme change from the page, or from the OS under "system", repaints the native window background too.
      const settings = {
        ...store,
        set: (key: string, value: Parameters<typeof store.set>[1]) => {
          store.set(key, value);
          if (key === SETTING_THEME) syncWindowBackgrounds();
          // A higher limit lets a queued run start now.
          if (key === SETTING_MAX_CONCURRENT) agents?.tick();
        },
      };
      nativeTheme.on('updated', syncWindowBackgrounds);

      // The preload asks synchronously before the page runs (see public/theme-boot.js). Only the app's own page.
      // sendSync waits with no timeout, so this must always answer, even when something throws.
      ipcMain.on(BOOT_CHANNEL, (event) => {
        let boot: BootInfo | null = null;
        try {
          if (isAppUrl(event.senderFrame?.url)) boot = { theme: themePreference() };
        } catch (e) {
          log.error('ppm:boot failed', e);
        }
        event.returnValue = boot;
      });

      // Every ticket change (from the board and from the agent bridge) goes through this one service.
      const agentRuns = createAgentRunsRepo(db);
      const tickets = createTicketService({
        db,
        context: (ticket, system) => ({
          system: system ? workflowSystem(system) : null,
          ...runContext(agentRuns, ticket.id),
        }),
        prSummary: (ticket) => ticketPr(agentRuns, ticket.id),
        onChanged: ({ action, ...change }) => {
          bus.emit('tickets.changed', change);
          agents?.onTicketChanged({ ticketId: change.ticketId, action });
        },
      });

      // GitHub and systems (PLAN-github-systems). The token stays in main: read per batch, never sent or logged.
      const gh = toolRunner('gh');
      const tokens = createTokenProvider({
        gh,
        pat: createPatStore({ file: path.join(userData, 'github-token.bin'), safeStorage }),
        log,
      });
      const repoCache = createRepoCache(db);
      const github = createGitHubService({ tokens, cache: repoCache, etags: new EtagCache(), log });
      // The same worca home for the CLI and the server, whoever starts it.
      const worcaTool = toolRunner('worca');
      const runWorca: typeof worcaTool = (args, options) => worcaTool(args, { env: worcaEnv(), ...options });
      const worcaCli = createWorcaCli(runWorca);
      const git = toolRunner('git');
      const systems = createSystemService({
        db,
        repos: repoCache,
        fetchRepo: (fullName) => github.fetchRepo(fullName),
        git,
        sshHost: createSshHostResolver(toolRunner('ssh')),
        gh,
        worca: worcaCli,
        ghAuthOk: async () => (await tokens.ghStatus()).ok,
        settings: store,
        homeDir: app.getPath('home'),
        log,
        onChanged: (change) => bus.emit('systems.changed', change),
      });
      const checkAllSystems = () =>
        void systems.checkAll().catch((e: unknown) => log.warn('system health check failed', e));
      const pickFolder = async (): Promise<string | null> => {
        const options = { properties: ['openDirectory' as const] };
        const r = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
        return r.canceled ? null : (r.filePaths[0] ?? null);
      };

      // The agent bridge (PLAN-worca-bridge). worca is a separate program that outlives PPM; only main talks to it.
      const worca = createWorcaSupervisor({
        worca: runWorca,
        log,
        logFile: path.join(logDir, 'worca.log'),
        onChange: (status) => bus.emit('worca.changed', status),
      });
      const socket = createWorcaSocket({
        endpoint: worca.attach,
        onFrame: (frame) => agents?.onFrame(frame),
        onClose: () => {
          agents?.onSocketClosed();
          // Say "offline" now, not at the next try to connect.
          void worca.attach();
        },
        log,
      });
      const openTicket = ({ key, spaceId }: Ticket) => {
        const win = mainWindow ?? createWindow();
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        bus.emit('app.openTicket', { key, spaceId });
      };
      agents = createAgentService({
        db,
        repo: agentRuns,
        tickets,
        client: createWorcaClient({ endpoint: worca.endpoint }),
        ensureWorca: worca.ensure,
        connect: () => socket.kick(),
        listRuns: worcaCli.runsByTag,
        runUrl: worcaCli.runUrl,
        withClient: github.withClient,
        workTreeRoot: (dir) => workTreeRoot(git, dir).catch(() => null),
        samePath,
        defaultBranch: async (system) => {
          const known = system.github_repo_id != null ? repoCache.get(system.github_repo_id)?.default_branch : null;
          if (known) return known;
          if (!system.full_name) throw new Error(`${system.name} has no GitHub repo`);
          const { default_branch: branch } = await github.fetchRepo(system.full_name);
          if (!branch) throw new Error(`GitHub names no default branch for ${system.full_name}`);
          return branch;
        },
        settings: {
          maxConcurrent: () => readMaxConcurrent(store.get(SETTING_MAX_CONCURRENT).value),
          mock: () => store.get(SETTING_MOCK_MODE).value === true,
          deleteBranch: () => store.get(SETTING_DELETE_BRANCH).value === true,
        },
        openExternal,
        onChanged: (ticketId) => bus.emit('agents.changed', { ticketId }),
        onAttention: createNotifier({
          language: () => store.get('ui.language').value,
          isFocused: () => BrowserWindow.getFocusedWindow() !== null,
          show: (notice, onClick) => {
            if (!Notification.isSupported()) return;
            const n = new Notification(notice);
            n.on('click', onClick);
            n.show();
          },
          open: openTicket,
        }),
        log,
      });

      const handlers: PpmHandlers = {
        ...createSystemHandlers({ appInfo, checkTools: (): Promise<ToolsReport> => checkTools(), openExternal }),
        ...createSettingsHandlers({ store: settings, bus }),
        ...createTicketHandlers({ service: tickets, agents }),
        ...createAgentHandlers({ agents, worca, connect: () => socket.kick() }),
        ...createGitHubHandlers({ github, onReposRefreshed: checkAllSystems }),
        ...createSystemsHandlers({ systems, pickFolder, hasSetting: (key) => store.get(key).found }),
      };
      registerIpc({ ipc: ipcMain, handlers, isTrustedSender: isAppUrl, log });

      createWindow();
      // Health on start: folders may have moved, gh may have signed out since the last run.
      checkAllSystems();

      // Runs that were going when PPM closed need worca up again; otherwise it is started with the first agent.
      if (agents.hasWork()) void worca.ensure().then(socket.kick, () => {});
      socket.start();
      agents.start();
      const bridge = agents;
      // Sleep drops the socket without a word.
      powerMonitor.on('resume', () => {
        log.info('the computer woke up');
        socket.reset();
        void bridge.reconcile();
        void bridge.watchPrs();
      });
      let stopped = false;
      app.on('will-quit', (event) => {
        bridge.stop();
        socket.stop();
        if (stopped || store.get(SETTING_KEEP_WORCA).value !== false) return db.close();
        // Asked to stop worca with PPM: hold the exit until it has paused its runs.
        event.preventDefault();
        stopped = true;
        void worca
          .stopIfStarted()
          .catch((e: unknown) => log.warn('could not stop worca', e))
          .finally(() => app.quit());
      });
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    })
    .catch((e: unknown) => {
      log.error('startup failed', e);
      app.exit(1);
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
