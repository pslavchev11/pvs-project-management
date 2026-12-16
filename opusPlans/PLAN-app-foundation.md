# PLAN: app foundation (Electron shell, typed IPC, local DB)

## Goal

An empty but production-shaped desktop app:

- Electron + electron-vite + React 19 + TypeScript (strict) + Tailwind CSS v4.
- A typed, validated bridge between UI and main process.
- A local SQLite database with migrations.
- A renderer that also runs **in a normal browser** against a mock API.
- Lint, unit and end-to-end tests in CI.

Nothing domain-specific yet beyond the empty tables.

## Why now

Every other plan writes into these folders and through this bridge. Two choices made here are expensive to change
later:

1. **All privileged work (DB, GitHub token, worca HTTP) lives in the main process.** The renderer never sees a secret
   and never calls worca: worca refuses non-loopback browser origins.
2. **The renderer depends on an `PpmApi` interface, not on Electron.** That is what lets impeccable's live mode and
   detector, Playwright and design reviews render the real UI in Chrome.

## Depends on

Nothing.

## Files to create

```
ppm/
  package.json                     # "type": "module"; scripts below
  electron.vite.config.ts
  tsconfig.json  tsconfig.node.json  tsconfig.web.json
  biome.json                       # lint + format (one tool)
  vitest.config.ts                 # two projects: "node" (shared + main) and "web" (renderer, jsdom)
  playwright.config.ts             # electron e2e
  .github/workflows/ci.yml
  .nvmrc                           # 22
  src/
    shared/
      api.ts                       # PpmApi contract: zod schemas for every request/response/event
      ipc-channels.ts              # channel name constants derived from api.ts
      result.ts                    # Result<T, PpmError> + error codes
    main/
      index.ts                     # app lifecycle, single-instance lock, window, CSP
      env/shell-path.ts            # load login-shell PATH on macOS/Linux
      env/tools.ts                 # locate git, gh, worca, claude, node; versions
      db/client.ts                 # open DB in app.getPath('userData'), WAL, foreign_keys=ON
      db/migrate.ts                # forward-only migrations from db/migrations/*.sql
      db/migrations/0001_init.sql  # settings (key TEXT PRIMARY KEY, value_json TEXT) only; plan 3 adds spaces/systems/tickets
      ipc/register.ts              # one ipcMain.handle per channel, zod-validated both ways
      ipc/handlers/system.ts       # app.getInfo, tools.check (first real handlers)
      events/bus.ts                # typed main→renderer event push (webContents.send)
      log.ts                       # file logger in userData/logs, rotation
    preload/
      index.ts                     # contextBridge.exposeInMainWorld('ppm', { invoke, on })
    renderer/
      index.html
      main.tsx
      api/index.ts                 # getApi(): PpmApi — electron impl if window.ppm exists, else mock
      api/electron.ts
      api/mock.ts                  # in-memory PpmApi with seed data; same zod schemas
      app/App.tsx                  # shell: top bar + routed outlet (placeholder pages)
      app/router.tsx               # hash routes: #/board, #/tickets/mine, #/tickets/all, #/workflow
      i18n/index.ts  i18n/en.json  i18n/bg.json
      styles/app.css               # @import "tailwindcss"; token import comes in plan 4
  e2e/smoke.spec.ts
```

## Implementation order

1. **Scaffold** with the electron-vite React-TS template. Name it: package `ppm`, `productName` "PVS Project
   Management", window title "PPM", and an `appId` such as `com.pvs.ppm` (it decides the `userData` folder, so set it
   before the first run that writes data). Pin the current stable Electron and record the version in
   the README. Turn on `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
2. **Security defaults** in `main/index.ts`:
   - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
   - A CSP meta tag in `index.html`: `default-src 'self'; img-src 'self' data: https://avatars.githubusercontent.com;
     connect-src 'self'` (dev adds the Vite websocket).
   - Block `window.open` and `will-navigate` to anything but your own origin; external links go through
     `shell.openExternal`, allow-listed to `https://github.com/` and `http://127.0.0.1:*`.
3. **Single-instance lock**: `app.requestSingleInstanceLock()`. A second launch focuses the first window and exits.
   Plan 7 depends on this. Two PPM processes would both read worca's events and could start the same ticket twice.
4. **Shell PATH** (`env/shell-path.ts`), run before anything spawns a process. On macOS and Linux, run
   `$SHELL -ilc 'printf "%s" "$PATH"'` once (timeout 3 s) and merge the result into `process.env.PATH`. On Windows,
   do nothing. Then `env/tools.ts` resolves `git`, `gh`, `worca`, `claude` and `node` and records each version.
   Treat `node` older than 22.19 as "worca can't run".
5. **Shared contract** (`shared/api.ts`): define `PpmApi` as zod schemas, starting with `app.getInfo`,
   `tools.check` and `settings.get/set`. Derive TS types with `z.infer`. The preload exposes only
   `invoke(channel, payload)` and `on(event, cb)`, each a thin wrapper around `ipcRenderer` and **without** passing the
   raw `ipcRenderer`.
6. **IPC registration** (`ipc/register.ts`): every handler validates its input and output with the same schema. It
   returns `Result` objects and never throws across IPC: Electron flattens thrown errors to a string and loses the code.
7. **Database.**
   - First check in the Electron main process whether `require('node:sqlite')` works (Electron's bundled Node). If it
     does, use `DatabaseSync` (no native module, same choice worca made).
   - If it doesn't, use `better-sqlite3` and add `electron-builder install-app-deps` to postinstall.
   - Record the decision in the README.
   - Enable WAL, `foreign_keys=ON` and `busy_timeout=5000`.
   - Migrations: numbered `.sql` files, a `schema_migrations` table, one transaction per file, forward only.
8. **Mock API** (`renderer/api/mock.ts`): implements the full `PpmApi` in memory, using the same zod schemas, so a
   change to the contract breaks the mock at compile time. Seed it with one space ("Travelmc"), three systems and
   about 12 tickets once plan 3 lands.
9. **App shell**: top bar with logo, space switcher (static), nav (My tickets, All tickets, Board, Workflow), New ticket
   button, language toggle EN/BG and theme toggle. Each page is a placeholder. Hash routing works in both Electron and
   the browser.
10. **i18n**: i18next + react-i18next. Every visible string goes through a key, from the first component, in both
    `en.json` and `bg.json`. Add a unit test that fails when a key exists in one file but not the other.
11. **Scripts** in package.json:
    - `dev` (electron-vite dev)
    - `dev:web` (Vite dev server for the renderer alone, mock API, port 5173)
    - `build`
    - `typecheck`
    - `lint`
    - `test` (vitest, both projects)
    - `test:e2e` (build, then Playwright with `_electron.launch`)
12. **CI** (`ci.yml`): on ubuntu and macOS, run `npm ci`, `typecheck`, `lint`, `test`, and `test:e2e` under
    `xvfb-run` on Linux.

## Edge cases found while exploring

- **The PATH problem.** A macOS app started from Finder or the Dock gets a minimal PATH (`/usr/bin:/bin:…`). worca,
  `gh` and `claude` are usually installed through npm, nvm or Homebrew, so `spawn('worca')` fails with ENOENT in the
  packaged app but works in `npm run dev`. Step 4 is not optional.
- **Native-module ABI mismatch.** With `better-sqlite3`, the binary built for Electron won't load in plain-Node vitest
  (and the reverse). Either run the DB tests through Electron as Node
  (`ELECTRON_RUN_AS_NODE=1 electron node_modules/vitest/vitest.mjs run --project node`) or keep the DB behind an
  interface and test SQL with the same driver Electron uses. Never `npm rebuild` back and forth in CI.
- **Errors across IPC** lose their class and fields. Hence step 6's `Result` objects.
- **Two windows or a reload** must not register IPC handlers twice. Register them once at `app.whenReady`, not per
  window.
- **`dev:web` must not crash on missing `window.ppm`.** `getApi()` chooses the mock. Plan 4's design tools and plan
  5's Playwright component checks depend on it.
- **Paths**: store every absolute path the app writes (repos, logs) through `app.getPath`. Never hard-code `~`. Windows
  paths with spaces must survive `spawn` (pass args as an array, never a shell string).

## Acceptance criteria

- [ ] `npm run dev` opens one window with the top bar. Running it a second time focuses the first window and the second
      process exits.
- [ ] `npm run dev:web` serves the same shell at `http://localhost:5173` in Chrome, with no console errors, using the
      mock API.
- [ ] In DevTools on the Electron window, `typeof require === 'undefined'` and `Object.keys(window.ppm)` is
      `['invoke','on']`.
- [ ] The Settings placeholder (or a debug page) shows `tools.check`: version or "missing" for git, gh, worca,
      claude and node. With the app started from Finder on macOS it finds the same tools as from a terminal.
- [ ] Quitting and reopening keeps a value written through `settings.set`. The DB file is in `userData`.
- [ ] Switching EN ↔ BG changes every visible label, and the i18n key-parity test passes.
- [ ] `npm run typecheck && npm run lint && npm test && npm run test:e2e` all pass locally and in CI.
