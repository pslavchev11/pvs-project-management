# worca contract (as observed)

What PPM can rely on when it drives worca from its Electron main process. Every statement below was **observed** by
`scripts/worca-probe.mjs` against a real `@worca/app` **1.22.0** server (mock mode, isolated home, Windows 11,
Node 24.16), unless it is marked _source only_. The recorded frames and answers live in `test/fixtures/worca/`; plan 7
(the bridge) replays them in its tests.

- Probe run: 2026-12-11, 139 s end to end, exit 0, `~/.worca-cc` untouched.
- Re-run: `npm run probe:worca` (needs worca installed globally, or `WORCA_BIN=<…>/@worca/app/src/cli/worca-cc.mjs`).
- Check the fixtures without worca: `npm run check:fixtures`.

**Go/no-go: GO.** Start, follow, answer, pause, resume, stop and push all work from a plain Node process as plan 7
assumes. Several details differ from what the plan expected, and four of them change the bridge design (see
[Bridge design impact](#bridge-design-impact)).

## Verdicts for the plan's facts

| # | Fact (from the plan) | Verdict | What we saw |
|---|----------------------|---------|-------------|
| 1 | `worca ui` serves UI + API on `127.0.0.1:4317`; `PORT` or `--port` changes it. | **Confirmed** | `worca ui start --port 4399` served on `127.0.0.1:4399`. The default 4317 is from source (`DEFAULT_UI_PORT`). |
| 2 | `<worcaHome>/ui.json` = `{ pid, host, port, token, version, startedAt }`, mode 0600, removed on exit; a hint only. | **Confirmed, one difference on Windows** | Exactly those six keys; `port` matched. Removed on `worca ui stop`. **A new token on every boot.** On Windows the mode reads `666` (NTFS ignores POSIX modes): the file is protected only by the profile folder's ACL. |
| 3 | `GET /api/health` → `{ name: '@worca/app', version }`, no token. | **Confirmed, with extra fields** | A local caller gets `{ name, version, pid, host, port, startedAt }`, with no token needed. |
| 4 | `<worcaHome>` = `<base>/.worca-cc`, base = `$WORCA_HOME` › saved `root` › OS home. `ui.json` lives there. | **Different (partly)** | Correct for the data dir and `ui.json`. **But `settings.json` always lives at `HOME`/`USERPROFILE`/`os.homedir()` + `/.worca-cc/settings.json`, whatever `WORCA_HOME` says** (`src/core/settings.mjs` `settingsFile()`). A server started with only `WORCA_HOME` set created `~/.worca-cc/settings.json` on the first probe run. Real isolation needs `HOME` and `USERPROFILE` pointed at the same base as well. |
| 5 | No auth for loopback callers; refuses a non-loopback Host or browser `Origin`; token needed under agent isolation. | **Confirmed, stricter than described** | Foreign `Host` → 403. `Origin: http://evil.example` → 403. **`Origin: http://localhost:5173` → 403 too**: an `Origin`, if present, must match `Host` exactly (same host *and* port). Same rule on the `/ws` upgrade (403). Without agent isolation, a request without the token → 200. Body: `{ "error": "forbidden: worca is a localhost-only tool" }`. |
| 6 | `POST /api/run` body fields; answers `{ runId }`, not the pipeline id. | **Confirmed** | `{ runId }` only. Every listed field was accepted. Two more were used: `sameAsSource: true` (run on the source branch) and `syncPolicy: 'origin'` (the answer to a `sync-diverged` refusal, see #8). |
| 7 | A missing `projectDir` is created as an empty folder, not refused. | **Confirmed, with an exception** | Outside any repo: the folder was created and the run started (`200 { runId }`). **Inside another repo's working tree: `400 NESTED_IN_REPO`, nothing created** (`{ error, code: 'NESTED_IN_REPO', repoRoot, partOf }`). |
| 8 | Refusals: 503 draining; 409 `engine-refused` / `exec-env-refused` / `preset-broken`; 400 bad fields. | **Confirmed for 400; 409 engine not tried; a new 409** | 400s carry `{ error }` with no `code` (both `projectDir` and `noProject`; `pr.open: 'maybe'`; a bad tag key). `engine-refused` was not tried (`--try-real-engine` is opt-in because it may spend tokens). **New: `409 { code: 'sync-diverged', kind: 'diverged', options: ['origin','cancel'], members: [{ projectKey, projectName, base, remote, ahead, behind, fetchedAt }], error }`** when the source branch has diverged from its remote and `syncBeforeStart` is on. |
| 9 | WS `/ws`: first frame `{ type: 'hello', bootId, runs }`; later frames carry `runId` plus a payload of type `exec`, `token`, … | **Different shape** | **Frames are flat: `{ type, ...payload, runId, seq }`. There is no `payload` wrapper.** `hello` also has `serverMock, flags, ask, git, design, extensionPairs`. Frame types seen: `run-created, state, exec, log, question, question-resolved, artifact, subagent, stepskills, title, done, md, json, void, pipelines-changed, projects-changed, memory-changed, memory-team-changed, readiness-added, readiness-changed, team-metrics-changed`. |
| 10 | The pipeline id first appears as `payload.id` of a `state` frame; resume makes a new `runId`. | **Confirmed (flat)** | It is `frame.id` on `type: 'state'`. `run-created` (the first frame of a run) has **no** pipeline id. `POST /api/resume` answers `{ ok, runId, pipelineId }`, so the new runId is known without waiting for a frame. |
| 11 | `/api/answer` needs a run live in this process; clarify payload `{ answers: [{ id, choice }] }`; `wf_auto` asks `kind: 'workflow'`. | **Confirmed** | Answering with a runId from before a restart → `400 { error: 'unknown runId' }`. Answering with the current runId → `200 { ok: true }`, then a `question-resolved` frame. The `workflow` question was not seen: the probe uses `wf_default`. |
| 12 | `POST /api/pause { runId }`, `/api/resume { pipelineId }`, `/api/stop { runId }` or `{ pipelineId }` (also for paused). | **Confirmed** | Pause right after the first `exec` frame won the race every time (`200 { ok: true }` → `done { status: 'paused', reason: null }`). Stop of a live run → `done { status: 'stopped' }`. Stop of a paused, not-live run by pipeline id → `200 { ok, pipelineId, status: 'stopped', runId: null }`. Pause with a stale runId → `400 unknown runId`. |
| 13 | DB statuses `created/running/paused/stopped/interrupted/done`; live-only `starting/pausing/error`. | **Different** | **`error` is persisted too**: the failed run G shows `status: "error"` in `worca runs --tag … --json`. |
| 14 | `worca runs <id> --json` and `worca runs --tag k:v --json` read the DB with no server. | **Confirmed** | Both ran with the server stopped, exit 0. `<id>` → one object; `--tag` → an array. The tag filter matches case-insensitively (`ppm-ticket:TST-1` found the stored `ppm-ticket:tst-1`). |
| 15 | Tags: key `^[a-z0-9][a-z0-9._-]{0,31}$`, one value per key, ≤ 20 per run. | **Confirmed, plus: values are lowercased** | A bad key → 400. **`ppm-ticket:TST-1` is stored and echoed as `ppm-ticket:tst-1`.** |
| 16 | Only 20 finished runs stay in memory (`FINISHED_RUN_CAP`); older ones come from the DB. | **Confirmed (source only), and hello is even narrower** | The cap was not exercised. But **after a restart `hello.runs` was `[]`**: paused runs from before the restart are not listed at all. `hello.runs` = runs live in *this* process, nothing more. |
| 17 | `POST /api/push { projectDir, id }` pushes a `sameAsSource` run's source branch; 409 when not merged back; no auto PR for source-branch runs. | **Confirmed, with a timing catch** | After merge-back: `200 { ok, remote, branch }`, and origin's branch moved. **Merge-back lands 0.7–1.8 s after the `done` frame**, and `/api/push` answers `409 "…not merged back…"` until then. For a feature-branch run: `409 "only a run on its source branch is pushed here. Create a PR instead"`. The "no auto PR" part was not tested (`pr.open: 'none'` throughout). |
| 18 | The CLI `worca --prompt …` runs in its own process and never opens a PR. | **Not tested (source/docs only)** | The probe only drives the server. |

## Exact shapes

### Starting a run

```http
POST /api/run
Host: 127.0.0.1:4399
x-worca-ui-token: <ui.json token>
Content-Type: application/json

{ "projectDir": "<abs path>", "prompt": "demo task", "title": "[TST-1] demo", "workflowId": "wf_default",
  "humanInLoop": true, "mock": true, "tags": ["ppm-ticket:TST-1"], "pr": { "open": "none" } }

200 { "runId": "7e7fe3d0-597d-4aa2-9ba1-5f3dc2b049de" }
```

The first frames for that runId: `run-created` `{ runId, title, projectDir, kind: 'run', status: 'starting', startedAt,
startedBy, lastAction, tags, labels }`, then `state` frames. The first `state` frame with an `id` gives the pipeline id
(8 hex chars, e.g. `ddcffc33`).

### Clarify question and answer

The question frame (`02-run-clarify-done.ndjson`):

```json
{ "type": "question", "id": "clarify-n_clarify-1", "kind": "clarify", "agent": "Clarify", "nodeId": "n_clarify",
  "questions": [
    { "id": "invalid-input",
      "question": "How should the feature handle invalid input — fail fast, coerce, or ignore?",
      "options": ["Fail fast with a clear error", "Coerce to a safe default", "Ignore and continue", "Reject at the boundary"],
      "allowFreeText": true, "confidence": [70, 15, 5, 10], "recommended": "Fail fast with a clear error" },
    { "id": "delete-behavior", "question": "Should delete be a hard delete or a soft delete?",
      "options": ["Hard delete", "Soft delete"], "allowFreeText": true }
  ],
  "runId": "<current runId>", "seq": 43 }
```

- `options` are **plain strings**. `confidence` (percent per option, same order) and `recommended` are optional:
  the second question has neither.
- The question `id` is stable across a resume (`clarify-n_clarify-1` again after the boot auto-resume).
- `choice` is the option string itself, or free text when `allowFreeText`.

The answer:

```http
POST /api/answer
{ "runId": "<current runId>", "id": "clarify-n_clarify-1",
  "payload": { "answers": [ { "id": "invalid-input", "choice": "Fail fast with a clear error" },
                            { "id": "delete-behavior", "choice": "Hard delete" } ] } }

200 { "ok": true }
```

Then `{ type: 'question-resolved', id, reason: 'answered', runId }` goes to every socket.

Answers for the other kinds, as worca's own `autoAnswerPayload` gives them (_source only_, the probe never saw these):
`workflow` → `{ decision: 'accept', name, nodes: {} }`; `form` → `{ form, version, values }`;
`recovery` → `{ decision: 'pause' }`; `plan` → `POST /api/runs/:runId/answer { id, decision: 'approve'|'revise'|'stop', feedback? }`.

### Ending frames

- Finished: `{ type: 'done', status: 'done', pipelineDir, real: false, runId, seq }`.
- Paused by a person: `{ type: 'done', status: 'paused', reason: null, detail: null, limitEngine: null, limitResetAt: null, … }`.
- Paused by a server stop (drain): the same, with `reason: 'drain'`.
- Stopped: `{ type: 'done', status: 'stopped', … }`.
- Failed: an `{ type: 'error', message }` frame, then `{ type: 'done', status: 'error' }`.

### Field names: branch, PR, cost

| What | Where |
|------|-------|
| Feature branch | `state.branch.feature` (`GET /api/history/:key/:id` → `.state.branch`); CLI `featureBranch`. Naming: `worca-cc/<slug of title>-<pipelineId>`, e.g. `[TST-1] demo` → `worca-cc/tst-1-demo-ddcffc33`. |
| Source branch | `state.branch.source`; history row `sourceBranch`; CLI `sourceBranch`. |
| Merge-back (same-branch runs) | `state.branch.mergeBack = { merged, sha, commits, at }`, plus `worktreeRemoved`, `branchKept`, `sameAsSource`. |
| Sync before start | `state.branch.sync = { result: 'up-to-date'\|'fast-forwarded'\|'remote-start'\|'diverged'\|…, ahead, behind, policy, policySource, log[] }`. |
| PR decision and outcome | `GET /api/pipelines/:id/pr-auto` → `{ prAuto: { open, slices, scope, source, outcome: { status: 'opened'\|'skipped'\|'failed'\|'waiting'\|'held'\|'blocked', final, reason?, urls?, draft?, at } } }`. Observed only as `skipped` ("the run's setting is Don't create a PR"). The PR URL is in `outcome.urls[]` and the DB columns `pipelines.pr_url / pr_number / pr_state` (_source only_; a real PR needs a GitHub remote). |
| Cost | `state.totalCostUsd`; history row `totalCostUsd`; CLI `costUsd`. Always `0` in mock mode. |
| Project key (history URLs) | `<repo folder name>-<8 hex>`, e.g. `probe-repo-9932a0ba`. From the history row's `projectKey`, or the `POST /api/projects` answer. |

## Behaviour the plan did not expect

1. **A server stop drains live runs; the next boot resumes them by itself.** `worca ui stop` pauses every live run
   with `reason: 'drain'` (D2 was waiting on its clarify question). On the next boot worca resumes those runs
   (`WORCA_AUTO_RESUME` defaults to `drain`), with a **new runId**. The run asks its pending question again (same
   question id), and the old runId is refused. A run that a *person* paused stays paused and is not resumed.
   `WORCA_AUTO_RESUME=0` turns this off; `=1` also resumes runs that crashed (`interrupted`).
2. **`hello.runs` after a restart is empty**, even with paused runs in the DB. Reconcile from `GET /api/history`
   or `worca runs --tag ppm-ticket:<key> --json`, never from the hello.
3. **Merge-back is asynchronous.** For a same-branch run the work lands on the source branch about 1–2 s after
   `done`. It shows as a `log` frame `{ source: 'worktree', text: '<project>: merged back into <branch> …' }`, then
   `pipelines-changed`, and `state.branch.mergeBack.merged` becomes `true`.
4. **A same-branch run works on a temporary branch.** With `sameAsSource: true`, worca still creates
   `worca-cc/<slug>-<id>` from the source, runs there, merges it back onto the source and removes the worktree
   (`branchKept: false`).
5. **A diverged source branch cannot be continued.** If the local branch has commits that origin lacks *and* origin
   has commits the local branch lacks, `POST /api/run` answers `409 sync-diverged`. Retrying with
   `syncPolicy: 'origin'` starts the run, but a same-branch run then **fails in its Sync stage**:
   `error` "A run on the source branch must start from an up-to-date <branch> … push or reconcile them, then start
   again", `done.status = 'error'`, no merge-back. If origin only moved ahead (someone pushed), `syncBeforeStart`
   fast-forwards the local branch and the run works (`sync.result: 'fast-forwarded'`).
6. **Tag values are lowercased** (see #15).
7. **The global `worca` on Windows is a `.cmd` shim.** The probe spawns
   `node <npm root -g>/@worca/app/src/cli/worca-cc.mjs` directly, which avoids `shell: true` and quoting problems.
8. **Without `sourceBranch` a run starts from the branch checked out in the project folder** (`resolveDefaultBranch`
   reads HEAD first), not from the repo's default branch. _Source only._
9. **`POST /api/stop` refuses an interrupted run**: only live and `paused` ones can be stopped. _Source only._
10. **A failed merge-back is final for the push.** `mergeBack = { merged: false, kind, reason }` is never rewritten, so
    `/api/push` keeps answering 409 even after someone merges the work by hand. PPM then looks at the PR's head on
    GitHub instead. _Source only._
11. **`/pr-auto` answers `{ prAuto: null }`** for a run without a PR record; 404 is only for an unknown run. _Source only._

## Bridge design impact

Pause, resume, answer and stop work as plan 7 assumes, so the design stands. These four points change it:

1. **Key everything on the pipeline id, and learn runIds from `state` frames, not just from our own calls.** A runId
   can change without PPM doing anything: the boot auto-resume (finding 1) gives a run a new runId, and the first
   PPM hears of it is a `run-created` frame, which has no pipeline id. The bridge must map `runId → pipelineId` from
   the first `state` frame carrying `id` for every runId it sees, and route questions and pauses to the newest
   runId per pipeline.
2. **Reconciliation on connect uses the DB, not `hello`.** On every (re)connect: read
   `worca runs --tag ppm-ticket:<key> --json` (or `/api/history`) for each ticket in an agent state, take status and
   pause reason from there, then apply `hello.runs` and live frames on top. A ticket in "Needs human" whose run
   came back with a new runId must re-show the question from the new `question` frame.
3. **"Request changes" must push right after merge-back, and treat divergence as a human step.**
   Sequence: run (`sameAsSource: true, sourceBranch: <PR branch>, syncBeforeStart: true, pr: { open: 'none' }`) →
   `done` → wait for `state.branch.mergeBack.merged === true` (or the "merged back" log frame) → `POST /api/push`.
   Pushing at once keeps the local branch from getting ahead of origin, which is the only way it can diverge. If
   `POST /api/run` answers `409 sync-diverged`, PPM does **not** retry with `syncPolicy: 'origin'` (the run would
   only fail). It shows "the PR branch diverged: reconcile it by hand" instead.
4. **Tag lookups must lowercase.** PPM writes `ppm-ticket:<KEY>` but compares tag values case-insensitively (or
   stores keys lowercased in the tag). The `--tag` filter already ignores case.

Smaller points for plan 7:

- PPM's main process must never send an `Origin` header (finding #5). That rules out Electron `net` requests from a
  renderer origin; use Node `http`/`ws` in the main process.
- Read the token from `ui.json` again after every reconnect: it changes on every boot.
- Validate `projectDir` before `/api/run`: it must exist and be the top of a git repo. worca creates missing folders
  and refuses nested ones.
- When PPM sets `WORCA_HOME` for anything (tests, a private worca), it must also set `HOME`/`USERPROFILE`, or
  `settings.json` lands in the real home.

## Found while building the bridge

Seen on worca 1.22.0, Windows 11, while implementing plan 7:

- **A detached start shows a console window.** With `detached: true` the `.cmd` shim opens a visible terminal on
  Windows. PPM starts it hidden and not detached there; the server still outlives PPM.
- **A mock run opens no PR.** With `WORCA_MOCK=1` and `pr.open` set, the run asks its question, works, commits and ends
  `done`, but there is no pull request. `e2e/agent-mock.spec.ts` therefore ends in Needs human (`PR_NOT_OPENED`).
- **`hello.runs[]` carries `pendingQuestion`.** A question asked while PPM was away can be shown at once.
- **`question-resolved` does not mean answered.** Its `reason` is `paused` when the server drains; worca asks the same
  question again after the next start.
- **`worca runs --tag ppm-ticket`** (the bare key) lists the runs of every ticket in one call.

## Fixture index

| File | Content |
|------|---------|
| `00-summary.json` | Everything the probe measured, as data (ids, statuses, responses, timings). |
| `01-health.json` | `/api/health` answer and `ui.json` (token redacted). |
| `02-run-clarify-done.ndjson` | Run A: start → clarify question → answer → done. |
| `03-run-pause-resume.ndjson` | Run B: pause after the first exec → `done paused` → resume (new runId, same pipeline) → done. |
| `04-run-stop.ndjson` | Run C: start → stop → `done stopped`. |
| `05-restart-hello.ndjson` | The drain of D2 during `worca ui stop`, the empty hello after the restart, D2's auto-resume and repeated question, the manual resume of D, the stop of paused D3 by pipeline id. |
| `06-errors.json` | Status and body of every refusal tried. |
| `07-history.json` | `GET /api/history`, run A's row, `GET /api/history/:key/:id`, `GET /api/pipelines/:id/pr-auto`. |
| `08-cli-runs.json` | `worca runs <id> --json` and `worca runs --tag ppm-ticket:TST-1 --json`, server stopped. |
| `09-same-branch.ndjson` | Runs E, F and G on run A's branch (`sameAsSource`): plain, after a remote push, diverged. |
| `10-push.json` | `/api/push` answers, origin SHAs before and after, sync and merge-back records for E/F/G. |

Each `.ndjson` line is one WS frame as received, plus `t` (ms since the segment started). Machine paths are replaced
with `<TMP>`, `<ROOT>` and `<HOME>`, and the token with `<UI_TOKEN>`.
