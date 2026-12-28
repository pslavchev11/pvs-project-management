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
  `sandbox`), sees only `window.ppm = { invoke, on, initialTheme }`, and depends on the `PpmApi` interface
  (`src/shared/api.ts`), never on Electron. Without `window.ppm` (a plain browser) it uses the mock.
- **IPC never throws.** Every channel answers a `Result` (`{ ok, value }` or `{ ok: false, error: { code, … } }`),
  validated with the same zod schemas on input and output, in main and in the mock alike.
- **One instance.** A second launch focuses the first window and exits.
- **userData** is `<appData>/com.pvs.ppm` (from the app id), holding `ppm.db` and `logs/`. Set `PPM_USER_DATA_DIR` to
  use another folder (the e2e tests do; it also lets you run a second, separate PPM).
- **PATH.** On macOS/Linux, main merges the login shell's `PATH` before spawning anything, so tools installed via
  Homebrew/nvm/npm are found when the app is started from Finder or the Dock. Settings → Tools shows what was found.

## Design foundation (plan 4)

- **Spec:** `PRODUCT.md` (who and why) and `DESIGN.md` (tokens in YAML frontmatter, then the rules). The tokens
  were sampled from the mockup screenshots.
- **Tokens:** `src/renderer/styles/tokens.css`, a Tailwind v4 `@theme` block that resets the default palette, type
  sizes and radii, so only tokens compile. Dark is the default; `[data-theme="light"]` redefines the same names.
  `test/design-tokens.test.ts` keeps the file equal to DESIGN.md's frontmatter and checks contrast in both themes.
- **Theme:** system / dark / light (Settings → Appearance; default system). The preload reads the stored value
  synchronously and `public/theme-boot.js` sets `data-theme` before first paint, so a launch never flashes.
- **Primitives:** `src/renderer/components/ui/` (Radix underneath for focus and keyboard). `npm run dev:web`, then
  open `http://localhost:5173/#/design` (dev builds only) to see every primitive in every state; switch dark/light
  and EN/BG there.
- **impeccable** (pinned dev dependency, skill in `.claude/skills/impeccable`):
  - `npx impeccable detect src/renderer` runs the source rules.
  - `npx impeccable detect http://localhost:5173/#/design` (with `dev:web` running) runs the rendered rules.
  - CI runs both. Ignores live in `.impeccable/config.json` and each has a reason.
  - To get the design hook that scans every UI file Claude Code edits, run
    `npx impeccable install -y --providers=claude --scope=project` once. It writes your untracked
    `.claude/settings.local.json`. Then reload Claude Code.
  - Don't define an `impeccable:manual-edit-validate` script in package.json: impeccable's live mode runs it.
  - Last review: `docs/design/review-design-page.md`.
- **taste-skill** is not installed here; DESIGN.md (Do's and Don'ts) explains why.

## Board UI (plan 5)

- **Screens:** the Board (`#/board`), its Backlog sub-tab (`#/board/backlog`), New ticket, the ticket drawer
  (`?ticket=TRV-12` over any page), and My tickets / All tickets (`#/tickets/mine`, `#/tickets/all`). Filters and
  the table sort live in the URL, so they survive a reload.
- **Moves:** drag a card (pointer, or Space + arrows + Space), press M on a card for *Move to*, or use the drawer's
  buttons. All three go through the workflow engine; a move it refuses dims the column with the reason. Writes are
  optimistic and roll back on error; a ticket changed while you dragged it gives "Changed while you were dragging".
  Starting the agent and merging a PR wait for worca and GitHub: the card moves once they confirm.
- **Data:** TanStack Query over the PpmApi (`src/renderer/data/`); `tickets.changed` events refresh only the ticket
  that changed.
- **Tests:** `npm test` (unit and component tests). `npm run test:e2e` builds, then runs two Playwright projects:
  `electron` (the built app, with its own userData per test) and `web` (tests tagged `@web`, in Chromium at
  1280 × 800 against `npm run dev:web`, which Playwright starts). Run one with `npx playwright test --project web`.
  The first time, run `npx playwright install chromium`.
- **Design check:** `npx impeccable detect "http://localhost:5173/#/board"` exits 0; the last audit is in
  `.impeccable/audit/`.


## GitHub and systems (plan 6)

- **Personal repos only.** PPM lists the repos you own and the ones you collaborate on under a user account
  (`GET /user/repos?affiliation=owner,collaborator`, then only `owner.type == "User"`). Organisation repos are never
  listed, cloned or requested: every `/repos/{owner}/{repo}` call is checked against that cache first and refused
  with `ORG_REPO` otherwise (`src/main/github/client.ts`).
- **Token:** `gh auth token` first; otherwise a personal access token pasted in Settings › GitHub, encrypted with
  Electron `safeStorage` in `<userData>/github-token.bin` (refused when the OS has no real encryption, such as Linux
  without a keyring). The token stays in main: it is never sent to the renderer, logged or written to the database.
- **Requests:** Octokit with throttling and retry. Every GET sends `If-None-Match`; a 304 is served from memory and
  the log says `github GET … 304 (etag)`. A rate limit fails at once with the reset time instead of looping.
- **Systems** (Settings › Systems): add one of your repos to the current space, then Clone. PPM first reuses a folder
  worca already has for the same repo (matching `origin`, https or ssh), otherwise runs `gh repo clone` into
  `<Clone into>/<owner>/<repo>` (default `~/PPM/repos`, which must not be inside a git repository), with progress
  and Cancel. It then runs `gh repo set-default` in the clone, `gh auth setup-git` once, and `worca add` as
  `owner-repo`. A reused folder is only read: PPM never pulls, checks out or deletes it.
- **Health** (`src/shared/systems.ts`): `REPO_GONE`, `NOT_CLONED`, `PATH_MISSING`, `ORIGIN_MISMATCH`, `EMPTY_REPO`,
  `ARCHIVED`, `NO_PUSH`, `NOT_IN_WORCA`, `GH_NOT_AUTHED`, in fix-first order. Checked on start, after a clone,
  registration or repo refresh, and when Settings › Systems opens. An agent ticket can go to Ready only on a ready
  system; otherwise the dimmed Ready column names the first reason.
- **Pull requests** (`src/main/github/pulls.ts`): find by head branch, merge readiness with reasons,
  ready-for-review through GraphQL, and merge pinned to the reviewed head sha. The live test runs only with
  `PPM_TEST_GITHUB_TOKEN` and `PPM_TEST_GITHUB_REPO=<you>/<throwaway repo>` set; it opens and merges a PR there.

## Agents and worca (plan 7)

- **Start:** drop an agent card from Ready on In progress, or press *Start the agent*. Nothing starts by itself just
  because it is Ready. *Retry* and *Request changes* do start the agent again. At most two agents run at once
  (Settings › worca); the rest queue in the order of the Ready column.
- **While it runs**, the ticket follows the run: In progress, Needs human (a question, a pause, a failure), In review
  once the PR is open, Done once it is merged, in PPM or on GitHub. Questions are answered in the drawer; the few
  kinds PPM cannot answer open in worca. A notification appears when a ticket needs you and PPM is not in front.
- **Taking a ticket back** (Backlog, Needs info, …) stops its run. If worca cannot be told right now, PPM remembers and
  stops the run as soon as worca is back.
- **A new run starts from the repo's default branch**, whatever your clone has checked out.
- **Request changes** works on the same branch and the same PR. PPM pushes that work itself and never forces it.
- **Merge** sends the commit you were looking at, so GitHub refuses if something newer was pushed meanwhile. The
  branch stays unless you turn on *Delete the branch after a merge*.
- **worca server:** PPM uses the one that is running, else starts `worca ui` on port 4317 (or the next free one) when
  an agent first needs it. It keeps running after PPM closes, unless you turn that off. Its output is in
  `<userData>/logs/worca.log`.
- **After a crash or a restart** of PPM or worca, PPM reads the runs again and repairs the board. A start that got no
  answer is looked for by its tag (`ppm-ticket:<KEY>`) and never sent twice.
- **Mock mode** (Settings › worca) runs worca's pretend agent: no tokens, but also no PR, so such a ticket ends in
  Needs human with "Finished without a pull request".
- **Code:** `src/main/worca/` (server, HTTP, WebSocket, contract), `src/main/agents/` (queue, mapping, PRs,
  reconciler). Only main talks to worca. In `npm run dev:web` a pretend agent plays a whole run.
- **Tests:** `test/agents` runs against a fake worca and a fake GitHub. `e2e/agent-mock.spec.ts` drives the built app
  against your installed worca in mock mode, with its own home folder; it is skipped when worca is missing.

## Workflow page (plan 8)

- **Screen:** `#/workflow`. A box per step with its tickets in the current space (a click lists them), an arrow per move
  with who makes it (a click explains it). *Show me what I do as* dims the moves of other roles, *Follow a ticket* walks
  one route, and *List* (`?view=list`, the default below 900 px) has the same moves as a table.
- **Generated, not drawn:** `src/shared/workflow/graph.ts` builds the arrows from the action table (`actions.ts`);
  `layout.ts` only says where they go. An arrow without a layout, or a layout without an arrow, throws. So after
  changing a rule, `test/workflow/graph.test.ts` fails until `layout.ts` (and the `workflow.moves` texts) follow.
- **Canvas:** [React Flow](https://reactflow.dev) (`@xyflow/react`, MIT). Its link stays visible in the corner: the
  authors ask for that unless you subscribe to React Flow Pro.
- **Tests:** `e2e/workflow.spec.ts` checks in a browser that no box or label overlaps at 1280 × 800 in both languages.
