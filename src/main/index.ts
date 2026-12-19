import path from 'node:path';
import { app, BrowserWindow, ipcMain, nativeTheme, session, shell, webContents } from 'electron';
import type { AppInfo, PpmHandlers, ToolsReport } from '../shared/api';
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
import { DB_FILE_NAME, openDatabase } from './db/client';
import { createSettingsStore } from './db/settings';
import { loadShellPath } from './env/shell-path';
import { checkTools } from './env/tools';
import { createEventBus } from './events/bus';
import { createSettingsHandlers } from './ipc/handlers/settings';
import { createSystemHandlers } from './ipc/handlers/system';
import { createTicketHandlers } from './ipc/handlers/tickets';
import { registerIpc } from './ipc/register';
import { createLogger } from './log';
import { createAppUrlCheck, isAllowedExternalUrl } from './security';
import { createTicketService } from './tickets/service';

/** Decides the userData folder (DB, logs, single-instance lock). Do not change it once users have data. */
export const APP_ID = 'com.pvs.ppm';
const WINDOW_TITLE = 'PPM';

// --- identity and single instance: before anything touches userData ---------------------------------------------

app.setPath('userData', process.env.PPM_USER_DATA_DIR || path.join(app.getPath('appData'), APP_ID));
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

// A second PPM would read the same worca events and could start the same ticket twice (plan 7). The second launch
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

  const openExternal = (url: string) => {
    if (isAllowedExternalUrl(url)) void shell.openExternal(url);
    else log.warn(`blocked external link ${url}`);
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
      backgroundColor: PAGE_BACKGROUND[resolveTheme(themePreference(), !nativeTheme.shouldUseDarkColors)],
      autoHideMenuBar: true,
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
      app.on('will-quit', () => db.close());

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

      const settings = createSettingsStore(db);
      themePreference = () => {
        const { value } = settings.get(SETTING_THEME);
        return isThemePreference(value) ? value : DEFAULT_THEME_PREFERENCE;
      };
      // The preload asks synchronously before the page runs (see public/theme-boot.js). Only the app's own page.
      ipcMain.on(BOOT_CHANNEL, (event) => {
        const boot: BootInfo | null = isAppUrl(event.senderFrame?.url) ? { theme: themePreference() } : null;
        event.returnValue = boot;
      });

      // Every ticket change (board, and later the agent bridge) goes through this one service.
      const tickets = createTicketService({ db, onChanged: (change) => bus.emit('tickets.changed', change) });

      const handlers: PpmHandlers = {
        ...createSystemHandlers({ appInfo, checkTools: (): Promise<ToolsReport> => checkTools() }),
        ...createSettingsHandlers({ store: settings, bus }),
        ...createTicketHandlers({ service: tickets }),
      };
      registerIpc({ ipc: ipcMain, handlers, isTrustedSender: isAppUrl, log });

      createWindow();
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
