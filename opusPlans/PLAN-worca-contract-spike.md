# PLAN: worca contract spike

## Goal

Before writing the bridge, confirm on a real worca 1.22.x install how a separate program starts, follows, answers,
resumes and stops worca runs. Record what it sees as fixture files that later tests replay. Output: one probe script,
one contract document, and a fixture folder. No app code.

## Why this is first

worca's web API is **not a documented public API**. It is the internal API of its own web UI (`ui/routes/**`,
`ui/server.mjs`, 10,946 lines). Everything PPM does with agents depends on it. A half-day check now replaces guesses
in every later plan with recorded behaviour, and the fixtures let plan 7 be tested without tokens or a live server.

## What the source already tells us (verified by reading worca @ f09b323)

| Fact | Where |
|------|-------|
| `worca ui` serves UI + API on `127.0.0.1:4317` (`PORT` env or `--port` to change). | `src/core/ui-instance.mjs` (`DEFAULT_UI_PORT`, `DEFAULT_UI_HOST`) |
| A running server writes `<worcaHome>/ui.json` = `{ pid, host, port, token, version, startedAt }`, mode 0600, removed on exit. It is a hint: a crash leaves it behind, so always re-probe. | `src/core/ui-instance.mjs` header comment |
| `GET /api/health` → `{ name: '@worca/app', version }`, no token needed. | `docs/instance-contract.md`, `UI_HEALTH_NAME` |
| `<worcaHome>` = `<base>/.worca-cc`, where base = `$WORCA_HOME` if set, else the `root` saved in `~/.worca-cc/settings.json` (Settings › General › Worca root folder), else the OS home. `ui.json` lives in `<worcaHome>`, so a moved root moves it. | `src/core/projects.mjs` `worcaHome()`, `docs/storage.md` |
| The API has no auth for loopback callers but **refuses any request whose Host or browser `Origin` is not loopback**. Under agent isolation a local caller must also send header `x-worca-ui-token: <token from ui.json>`. | `ui/server.mjs` ~1944–2075 (S1, G1, `UI_TOKEN_HEADER`) |
| `POST /api/run` body: exactly one of `projectDir` / `workspaceId` / `noProject`; `prompt` or `promptMarkdown`; optional `title`, `workflowId` (`wf_default`, `wf_auto`, saved ids), `humanInLoop` (bool), `mock` (bool), `tags` (`["key:value"]`), `pr: { open: 'none'\|'draft'\|'ready' }`, `syncBeforeStart` (bool), `syncPolicy` (`'origin'`\|`'last-fetch'`), `sourceBranch`, `featureBranch`. Answers `{ runId }` (a fresh UUID), **not** the pipeline id. | `ui/server.mjs` `startRunHandler` (2780–3690), `src/core/pr-auto.mjs:31` |
| A project run whose `projectDir` does not exist is **created as an empty folder** (git mode), not refused. | `ui/server.mjs` ~3437 (`if (!fs.existsSync(projectDir))` → mkdir) |
| Refusals: 503 while draining; 409 `engine-refused` (e.g. Claude Code not signed in), 409 `exec-env-refused`, 409 `preset-broken`; 400 for bad fields. | `startRunHandler` |
| Live events go out on WebSocket `/ws`. The first frame is `{ type: 'hello', bootId, runs: [...] }`. Each run summary has `runId`, `pipelineId`, `status`, `pauseReason`, `pendingQuestion`, …. Later frames carry `runId` (UUID) plus one of `exec, token, log, question, artifact, state, done, error, subagent, title, …`. | `ui/server.mjs:908` (`EVENT_NAMES`), `summarizeRuns` (1465), hello (1196) |
| The **pipeline id** (durable short id, the DB key) first appears as `payload.id` of a `state` frame. **Resume makes a new `runId` for the same pipeline.** | `ui/server.mjs:1655–1668`, `/api/resume` comment |
| `POST /api/answer { runId, id, payload }`: `runId` must be a run **live in this server process**. Clarify payload = `{ answers: [{ id, choice }] }`. A workflow proposal (`wf_auto`) asks a `kind: 'workflow'` question, answered with `{ decision: 'accept' }`. | `ui/routes/runs/control.mjs`, `src/core/run-harness.mjs:858` |
| `POST /api/pause { runId }`, `POST /api/resume { pipelineId }` → new live entry, `POST /api/stop { runId }` or `{ pipelineId }` (stops a paused one too). | `ui/routes/runs/control.mjs` |
| DB statuses: `created \| running \| paused \| stopped \| interrupted \| done`. Live-only statuses: `starting`, `pausing`, `error`. | `src/cli/runs.mjs` `STATUSES`, `ui/routes/runs/runs.mjs` |
| `worca runs <id> --json` and `worca runs --tag k:v --json` read the DB directly, with **no server needed**. | `src/cli/runs.mjs` |
| Tags: key `^[a-z0-9][a-z0-9._-]{0,31}$`, one value per key, at most 20 per run. | `src/shared/run-tags.mjs` |
| Only 20 finished runs stay in the server's memory (`FINISHED_RUN_CAP`). Older ones are read from the DB. | `ui/server.mjs:921` |
| `POST /api/push { projectDir, id }` pushes a `sameAsSource` run's source branch to its sync remote. It answers 409 when the work was not merged back onto the source (branch moved, dirty checkout). worca never auto-opens a PR for a source-branch run. | `ui/routes/history/branches-and-push.mjs`, `docs/shape-it-first.md` |
| The CLI's `worca --prompt …` runs **in its own process** and never opens a PR by itself ("there is no server to do it"). | `docs/shape-it-first.md` "Pull requests when a run finishes" |

## Files to create (in the new `ppm` repo)

```
ppm/
  scripts/worca-probe.mjs              # the probe (plain Node 22, deps: ws)
  docs/worca-contract.md               # results table: each fact above → confirmed / different (+ what instead)
  test/fixtures/worca/
    01-health.json
    02-run-clarify-done.ndjson         # every WS frame of a mock run, one JSON per line, with t (ms since start)
    03-run-pause-resume.ndjson
    04-run-stop.ndjson
    05-restart-hello.ndjson            # hello after a server restart with a paused run
    06-errors.json                     # status + body of each refusal tried
    07-history.json                    # GET /api/history and GET /api/history/:key/:id for one finished run
    08-cli-runs.json                   # `worca runs <id> --json` and `worca runs --tag … --json`
    09-same-branch.ndjson              # a run continuing on an existing branch (sameAsSource)
    10-push.json                       # POST /api/push answers: success, and after the branch moved
```

## Implementation order

1. **Isolated worca home.** The probe never touches your real `~/.worca-cc`. It creates `tmp/probe-home` and runs
   every worca command with `WORCA_HOME=<abs path to tmp/probe-home>` and `WORCA_MOCK=1`. Mock mode runs the full
   pipeline offline with no tokens.
2. **Throwaway repo.** `git init` a repo in `tmp/probe-repo` with one commit on `main` and an `origin` remote pointing
   to a bare repo at `tmp/probe-origin.git`, so sync and branch logic have a remote.
3. **Start the server**: spawn `worca ui --port 4399` (not 4317, so it never collides with a worca you already run).
   Poll `GET http://127.0.0.1:4399/api/health` until `name === '@worca/app'` (timeout 60 s). Read
   `tmp/probe-home/.worca-cc/ui.json` and check that `port` matches. Save the body to `01-health.json`.
4. **Client rules.** Every HTTP call is made from Node, with `Host: 127.0.0.1:4399`, no `Origin` header, and
   `x-worca-ui-token` from ui.json. Open the WS `ws://127.0.0.1:4399/ws` with the same token header and log every
   frame, timestamped, to the current fixture file.
5. **Register the project**: `POST /api/projects { name: 'probe-repo', path }`. Record the response.
6. **Run A (clarify → done)**: `POST /api/run { projectDir, prompt: 'demo task', title: '[TST-1] demo',
   workflowId: 'wf_default', humanInLoop: true, mock: true, tags: ['ppm-ticket:TST-1'], pr: { open: 'none' } }`.
   - Record the `runId`. Wait for the first `state` frame whose payload has `id`. That is the pipelineId.
   - If a `question` frame arrives: record its exact shape (`kind`, `questions[].id/options/recommended`), then answer
     it with `POST /api/answer { runId, id, payload: { answers: [...] } }` using each question's `recommended`
     choice, falling back to the first option.
   - Wait for `done`. Record `payload.status`.
   - Write the frames to `02-run-clarify-done.ndjson`.
7. **Run B (pause → resume)**: start like A. After the first `exec` frame call `POST /api/pause { runId }`. Wait
   for `done` with status `paused`, then `POST /api/resume { pipelineId }`. Record the **new** runId and check that
   later frames carry it. Wait for `done`. → `03-…`.
   Mock runs can finish in seconds. If the pause loses the race (400 `CANNOT_PAUSE`), record that too, then pause
   while run B is waiting on its clarify question instead (start it with `humanInLoop: true` and don't answer).
8. **Run C (stop)**: start, then `POST /api/stop { runId }` → `04-…`.
9. **Restart**: start run D, pause it, stop the server with `worca ui stop` (with `WORCA_HOME` set), start it again,
   reconnect the WS and record the hello (`bootId` must differ; D must appear paused). Then resume D by pipelineId.
   → `05-…`.
10. **Refusals** → `06-errors.json`:
    - `POST /api/run` with both `projectDir` and `noProject: true`;
    - with `pr: { open: 'maybe' }`;
    - with `Origin: http://evil.example`;
    - **without `mock`** (real engine). This tells you whether `engine-refused` appears when Claude Code is not signed
      in. Skip it if you are signed in and don't want to spend tokens.
11. **Reads** → `07-history.json`: `GET /api/history`, then `GET /api/history/:key/:id` and
    `GET /api/pipelines/:id/pr-auto` for run A. Note where `featureBranch`, `pr_url`/`pr` and cost appear.
12. **CLI reads** → `08-cli-runs.json`: `worca runs <pipelineId> --json` and `worca runs --tag ppm-ticket:TST-1 --json`.
13. **Run E (continue on an existing branch, i.e. request changes)**:
    - In `tmp/probe-repo`, push run A's feature branch to the bare origin (`git push origin <featureBranch>`).
    - Then `POST /api/run { projectDir, prompt: 'apply review feedback', sourceBranch: <featureBranch>,
      sameAsSource: true, pr: { open: 'none' }, syncBeforeStart: true, mock: true, tags: ['ppm-ticket:TST-1'] }`.
    - After `done`, call `POST /api/push { projectDir, id: <pipelineId> }` and check that the branch's sha in
      `tmp/probe-origin.git` moved.
    - Then repeat, but first push an extra commit to that branch in the bare origin: record what `syncBeforeStart`
      does and what `/api/push` answers.

    Record everything in `09-same-branch.ndjson` and `10-push.json`.
14. **Write `docs/worca-contract.md`**: one row per fact in the table above (confirmed / different, and what you saw
    instead), plus the exact question shapes and the field names for branch, PR and cost.
15. **Tear down**: `worca ui stop`, then delete `tmp/`.

## Edge cases found while exploring (a weaker model would miss these)

- **Never call the API from the Electron renderer.** In a packaged app the renderer's `Origin` is `file://` or a custom
  scheme, and worca's S1 guard answers 403. Only Node (the main process) can call it. The probe must call from Node
  without an `Origin` header so it proves the same path the app will use.
- **`runId` ≠ `pipelineId`, and `runId` changes on every resume.** Anything persistent keys on `pipelineId`.
  `/api/answer` and `/api/pause` need the *current* `runId`, which you only know from WS frames or the hello.
- **`/api/answer` only works while the run lives in the server's memory.** After a server restart, a run that was
  waiting on a question comes back paused or interrupted, not waiting. Record what actually happens in step 9.
- **A wrong `projectDir` silently creates an empty folder** and starts a run there. PPM must check the folder exists
  and is a git repo before calling `/api/run`.
- **`wf_auto` with `humanInLoop: true` asks a workflow-proposal question first** (`kind: 'workflow'`). The probe uses
  `wf_default` to avoid it; note in the contract whether you saw it.
- **The finished-run cap (20)** means `hello.runs` is not a complete list. Reconciliation must use
  `/api/history` or the CLI.
- **`ui.json` can be stale.** A crashed server leaves it. Always probe `/api/health` and compare `version`.
- **Do not point the probe at your real worca home.** worca's DB migrations are forward-only. A newer worca touching
  your real DB, or test runs mixed into your history, can't be undone.

## Acceptance criteria

- [ ] `node scripts/worca-probe.mjs` exits 0 on a machine with `@worca/app` 1.22.x installed, in under 5 minutes,
      without touching `~/.worca-cc` (check that its mtime is unchanged).
- [ ] All 10 fixture files exist, and every `.ndjson` line parses as JSON.
- [ ] `docs/worca-contract.md` gives a verdict for every row of the table above, plus the exact clarify question and
      answer shapes.
- [ ] In `03-run-pause-resume.ndjson` the frames after resume carry a different `runId` and the same pipeline id.
- [ ] `06-errors.json` shows a 403 for the foreign `Origin` request.
- [ ] **Go/no-go**: if pause/resume/answer don't work as described, open the contract doc with a "Bridge design
      impact" section before plan 7 starts.
