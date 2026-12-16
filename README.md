# pvs-project-management
PVS Project Management (PPM): a local desktop app for tickets across your GitHub repos, with
[worca](https://github.com/worca-org/worca) as the agent runner. Plans live in `opusPlans/`.

## worca contract spike (plan 1)

- `npm run probe:worca`: starts a throwaway worca UI (isolated home, mock mode, port 4399), drives runs through it and
  records fixtures in `test/fixtures/worca/`. Needs `@worca/app` 1.22.x installed globally, or
  `WORCA_BIN=<path to @worca/app/src/cli/worca-cc.mjs>`. Takes about 2–3 minutes.
- `npm run check:fixtures`: checks the recorded fixtures (no worca needed).
- `docs/worca-contract.md`: what was observed, and what it means for the bridge (plan 7).

## The app (plan 2: foundation)

Electron **45.8.0** (pinned; bundles Node 24.24 and Chromium) + electron-vite 6 + React 19 + TypeScript (strict,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) + Tailwind CSS v4. Node 22.19 or newer for development
(`.nvmrc`).

| Script | What it does |
|---|---|
| `npm run dev` | Electron with hot reload. |
| `npm run dev:web` | The renderer alone at `http://localhost:5173`, on the in-memory mock API (no Electron). |
| `npm run build` | Builds main, preload and renderer into `out/`. |
| `npm run typecheck` | `tsc` over the node, web and e2e projects. |
| `npm run lint` | Biome (lint + format check). `npm run lint:fix` applies fixes. |
| `npm test` | Vitest: `node` project (shared + main, incl. SQLite) and `web` project (renderer, jsdom). |
| `npm run test:e2e` | Builds, then Playwright drives the real Electron app (`e2e/`). |

### Decisions

- **Database: `node:sqlite` (`DatabaseSync`), not `better-sqlite3`.** It loads in Electron 45's main process (checked:
  Node 24.24, SQLite 3.54.1), so there is no native module, no `install-app-deps`, and no ABI mismatch between
  Electron and plain-Node Vitest: the DB tests run the same driver the app uses. Same choice worca made. WAL,
  `foreign_keys=ON`, `busy_timeout=5000`; forward-only numbered migrations in `src/main/db/migrations/`.
- **All privileged work lives in main.** The renderer is sandboxed (`contextIsolation`, no `nodeIntegration`,
  `sandbox`), sees only `window.ppm = { invoke, on }`, and depends on the `PpmApi` interface
  (`src/shared/api.ts`), never on Electron. Without `window.ppm` (a plain browser) it uses the mock.
- **IPC never throws.** Every channel answers a `Result` (`{ ok, value }` or `{ ok: false, error: { code, … } }`),
  validated with the same zod schemas on input and output, in main and in the mock alike.
- **One instance.** A second launch focuses the first window and exits.
- **userData** is `<appData>/com.pvs.ppm` (from the app id), holding `ppm.db` and `logs/`. Set `PPM_USER_DATA_DIR` to
  use another folder (the e2e tests do; it also lets you run a second, separate PPM).
- **PATH.** On macOS/Linux, main merges the login shell's `PATH` before spawning anything, so tools installed via
  Homebrew/nvm/npm are found when the app is started from Finder or the Dock. Settings → Tools shows what was found.
