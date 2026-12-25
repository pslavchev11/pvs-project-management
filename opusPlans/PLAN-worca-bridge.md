# PLAN: worca bridge (agent tickets end to end)

## Goal

An agent-route ticket in Ready is handed to worca. PPM then follows the run and moves the ticket by itself:

- **In progress** while worca works;
- **Needs human** when worca asks or pauses (you can answer clarify questions inside PPM);
- **In review** when the PR is open;
- **Done** when the PR is merged.

It survives PPM restarts, worca restarts and laptop sleep, and never starts the same ticket twice.

## Why now

This is the reason PPM exists. It goes last because it needs:

- the contract recorded by the spike (plan 1);
- the engine's transitions (plan 3);
- healthy systems and a GitHub PR client (plan 6).

## Depends on

PLAN-worca-contract-spike (fixtures + `docs/worca-contract.md`), PLAN-ticket-workflow-engine, PLAN-github-systems.
Anything below marked **[spike]** must match `docs/worca-contract.md`. Where it differs, the contract document wins:
update this plan's code, not the contract.

## Architecture (all in the main process)

```
            ┌──────────── PPM main process ─────────────┐
 renderer ⇄ │ ipc ─ AgentService ─ Scheduler              │
   (IPC)    │          │    │        │                   │
            │   WorcaClient WorcaSocket  Reconciler ─ PrWatcher ─ GitHub (plan 6)
            │      HTTP        WS /ws      (CLI + HTTP)  │
            └──────┬────────────┬───────────────────────┘
                   ▼            ▼
             worca ui (127.0.0.1:4317, separate process, kept running)
```

## Files to create or change

```
src/main/worca/supervisor.ts     # find-or-start the worca server; version check; watchdog
src/main/worca/client.ts         # HTTP: health, startRun, answer, pause, resume, stop, history, prAuto
src/main/worca/socket.ts         # WS /ws: hello, typed frames, reconnect with backoff, drops token/log frames
src/main/worca/contract.ts       # zod schemas for the response/frames PPM reads (from the spike fixtures)
src/main/worca/cli.ts            # (from plan 6) + runsByTag()
src/main/agents/repo.ts          # agent_runs SQL
src/main/agents/prompt.ts        # ticket → promptMarkdown
src/main/agents/service.ts       # requestStart, answer, resumeOrStart, stop; applies engine transitions
src/main/agents/mapping.ts       # pure: worca status/frame → { runPatch, ticketAction? }
src/main/agents/scheduler.ts     # concurrency limit, Ready order, queue
src/main/agents/reconciler.ts    # boot / bootId change / every 5 min / after wake
src/main/agents/pr-watcher.ts    # in_review tickets: PR merged/closed via plan 6 pulls.ts
src/main/notify.ts               # OS notification on needs_human / in_review
src/main/db/migrations/0004_agent_runs.sql
src/shared/api.ts                # + agents.status, agents.answer, agents.stop, agents.openInWorca, worca.status,
                                 #   settings for maxConcurrentAgents / keepWorcaRunning / mockMode ; event agents.changed
src/renderer/features/ticket/AgentPanel.tsx      # replaces the plan 5 placeholder
src/renderer/features/ticket/ClarifyForm.tsx     # native answers for kind clarify/questions
src/renderer/features/board/TicketCard.tsx       # agent slot: queued #n / step / cost / "Needs you"
src/renderer/features/settings/WorcaSettings.tsx
test/fake-worca/server.ts        # Express + ws; replays test/fixtures/worca/*.ndjson; scriptable failures
test/agents/*.test.ts            # integration tests against the fake
e2e/agent-mock.spec.ts           # optional: real `worca ui` in mock mode, isolated WORCA_HOME
```

### Schema (0004_agent_runs.sql)

```sql
CREATE TABLE agent_runs (
  id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL REFERENCES tickets(id), attempt INTEGER NOT NULL,
  state TEXT NOT NULL,          -- queued|starting|running|waiting|paused|interrupted|stopped|error|done
  pipeline_id TEXT UNIQUE,      -- worca's durable id (null until the first state frame)
  live_run_id TEXT,             -- worca's current live UUID; changes on every resume
  boot_id TEXT,                 -- worca server boot the live id belongs to
  tag TEXT NOT NULL,            -- 'ppm-ticket:TRV-12'
  project_dir TEXT NOT NULL, title TEXT NOT NULL,
  pause_reason TEXT, pause_detail TEXT, pending_question_json TEXT, error_text TEXT,
  cost_usd REAL NOT NULL DEFAULT 0, active_ms INTEGER NOT NULL DEFAULT 0,
  feature_branch TEXT, pr_url TEXT, pr_number INTEGER, pr_state TEXT,
  requested_at TEXT NOT NULL, started_at TEXT, ended_at TEXT, updated_at TEXT NOT NULL
);
-- at most one unfinished run per ticket: the database refuses a double start
CREATE UNIQUE INDEX agent_runs_one_active ON agent_runs(ticket_id)
  WHERE state IN ('queued','starting','running','waiting','paused','interrupted');
```

## Implementation order

1. **Supervisor**:
   - **Find worca's home.** `<base>/.worca-cc`, where base is `$WORCA_HOME` if set, else `root` from
     `~/.worca-cc/settings.json`, else the OS home (worca's own `worcaHome()` rule). Default to the same home as your
     CLI, so PPM runs also appear in worca's own UI. Pass the resolved base folder as `WORCA_HOME` (the base, not the
     `.worca-cc` folder inside it) to every `worca` child process, so the CLI and the server always agree.
   - **Attach if a server is running.** Read `ui.json`, then `GET /api/health`. If `name === '@worca/app'`, attach.
   - **Otherwise start one.** Spawn `worca ui --port 4317` with `detached: true`, `windowsHide: true`, stdio to
     `userData/logs/worca.log`, then `unref()`. Wait up to 60 s for health.
   - **Port taken by another program**: try the next port and tell the user.
   - **Version**: compare against `SUPPORTED_WORCA = '>=1.22.0 <1.23.0'` (whatever the spike was run on). Outside it,
     show a warning banner. A different major version stops agent starts.
   - **Health checks**: run `tools.check` plus `worca doctor` on demand, and show them in Settings › worca.
   - **PPM quits**: leave worca running by default (setting "Stop worca when PPM quits", off).
2. **Client** (`client.ts`):
   - Node `fetch` to `http://127.0.0.1:<port>`, with header `x-worca-ui-token` from `ui.json` and **no Origin**.
   - Every response PPM uses is parsed with `contract.ts`. Unknown fields are allowed; missing required ones are a
     typed `ContractError`.
   - Errors come back as `{ status, code, message }`.
3. **Socket** (`socket.ts`):
   - Connect to `/ws` with the same header. Keep `bootId` from `hello`.
   - Reconnect with backoff (1 s → 30 s).
   - Drop `token` and `log` frames at once (high volume). Emit `hello`, `state`, `question`, `done`, `error`,
     `title`, `exec`.
   - A changed `bootId` triggers the reconciler.
4. **Mapping** (`mapping.ts`, pure, table-tested with the fixtures). Every row below is idempotent, so replayed frames
   change nothing:

   | worca signal | agent_runs.state | ticket action (engine) |
   |---|---|---|
   | `POST /api/run` accepted `{ runId }` | starting | `agent_starts` (ready → in_progress) |
   | first `state` with `payload.id` | running (+ `pipeline_id`) | — |
   | `question` (any kind) | waiting (+ question) | `stuck_ask_human` |
   | answer accepted | running | `agent_answered` |
   | `done` status `done`, PR found | done (+ PR) | `pr_opened` |
   | `done` status `done`, no PR (push failed, gh not signed in…) | done | `stuck_ask_human`, reason `PR_NOT_OPENED` |
   | `done` status `paused` | paused (+ `pauseReason`) | `stuck_ask_human` |
   | `done` status `stopped` / `interrupted`, or `error` | stopped / interrupted / error | `stuck_ask_human` |
   | `done` after a request-changes run, `/api/push` ok | done | `pr_opened` (`updatedPr: true`) |
   | Merge button, GitHub confirmed | — | `merge_pr` |
   | PR merged on GitHub (PrWatcher) | — | `pr_merged` (no-op if already Done) |

5. **Prompt** (`prompt.ts`), sent as `promptMarkdown`:
   - `# <title>`, then `Ticket: TRV-12 · Type: bug`, the description;
   - a `## Clarifications` section built from the ticket's `ask_for_info` / `answered` events (question and answer
     pairs), so the agent sees what was already settled;
   - after a `request_changes`, a `## Requested changes` section with that feedback and the previous PR link.
6. **Start** (`service.requestStart`), always in this order:
   - a. In one DB transaction:
     - the engine says `agent_starts` is available;
     - system health is ready;
     - `project_dir` exists and is a git repo;
     - then insert an `agent_runs` row with state `queued`. The unique index turns a double click into a refusal.
   - b. **Scheduler**: if active runs (`starting`, `running`, `waiting`) < `maxConcurrentAgents` (default 2), take
     queued runs in Ready order: highest priority first. Otherwise the card shows "Queued #n".
   - c. **Resume or new run.** If the ticket's latest run is `paused` or `interrupted` with a `pipeline_id`, call
     `POST /api/resume { pipelineId }` and store the new `runId`. Otherwise call `POST /api/run` with:
     - `projectDir`, `promptMarkdown`, `title: '[TRV-12] <title>'`, `workflowId: 'wf_default'`;
     - `humanInLoop: ticket.agent_ask_questions`;
     - `tags: ['ppm-ticket:TRV-12']`;
     - `pr: { open: ticket.agent_pr_mode }`;
     - `syncBeforeStart: true`, `syncPolicy: 'origin'`;
     - `mock: settings.mockMode`.
   - d. Set state `starting`, store `live_run_id` and `boot_id`, apply `agent_starts`.
   - e. **On a refusal** (4xx/503): state `error` with worca's message and code, and the ticket **stays in Ready** with
     a red "Couldn't start" badge. **On a timeout or network error**: keep `starting` without a runId and let the
     reconciler find the run by tag. **Never send the POST a second time on your own.**
7. **Answer** (`service.answer`):
   - For `kind: 'clarify' | 'questions'`, `ClarifyForm` shows each question:
     - its options as radio buttons, with `recommended` pre-selected;
     - an "Other" free-text field.
   - Submit with `POST /api/answer { runId: live_run_id, id, payload: { answers: [{ id, choice }] } }`.
   - A 409 (`STALE`, `STOP_ANSWERED`) means re-read the run.
   - Every other kind (gate, plan, recovery, form, workflow, care, prototype) shows **"Open in worca"**, which uses
     `uiUrl` from `worca runs <id> --json`, and PPM keeps listening.
8. **Retry / Stop**:
   - `retry` (needs_human → ready) sends the ticket back to the queue. Step 6c then resumes the paused pipeline instead
     of starting over.
   - **Stop** calls `POST /api/stop { pipelineId }` (works for paused runs too).
   - For `pauseReason` `usage_limit`, show the reset time and do not offer auto-retry.
9. **Reconciler**: runs at PPM start, on a `bootId` change, every 5 minutes, and after `powerMonitor` `resume`.
   - Read `worca runs --tag ppm-ticket --json`: one call lists every PPM run, even with the server down
     **[spike: list fields]**.
   - For each, apply `mapping.ts` from its DB status.
   - **Adopt** runs whose tag names a ticket but which have no `agent_runs` row with that `pipeline_id`: the crash
     window between POST and commit.
   - Mark rows still `starting` with no runId after 2 minutes, and no run with their tag, as `error`
     ("start not confirmed").
   - Refresh `live_run_id` from `hello.runs` (by `pipelineId`).
10. **PR**:
    - When `done` arrives, read the PR from `GET /api/pipelines/:id/pr-auto` / history **[spike: field names]**.
      Fallback: `pulls.findPullByHead(owner, repo, feature_branch)`.
    - **PrWatcher** polls only tickets in In review, every 2 minutes, with ETags. `merged` → `pr_merged`.
      `closed` without merge → badge "PR closed", no automatic move.
11. **Merge from PPM** (the Merge button, or dropping the card on Done):
    - a. `getMergeReadiness`. If the only reason is `DRAFT`, ask "Mark ready for review and merge?" and call
      `markReadyForReview` first.
    - b. `mergePull` with the chosen method and the `head.sha` shown in the ReviewPanel.
    - c. Only after GitHub answers merged, apply `merge_pr` and set `pr_state = 'merged'`. Then delete the branch if
      the setting is on.
    - d. A refusal (405/409) re-reads the PR. If it is already merged (you merged on GitHub at the same moment),
      apply `pr_merged`. Otherwise show the reason and leave the ticket in In review.
12. **Request changes on the agent route.** The PR stays open, and the agent works **on the same PR** (confirmed):
    - a. `request_changes` stores the feedback (event payload) and moves the ticket to Ready. The PR is not closed.
    - b. When the scheduler starts it, `POST /api/run` gets:
      - `sourceBranch: <PR head branch>`, `sameAsSource: true`;
      - `pr: { open: 'none' }` (the PR already exists);
      - `syncBeforeStart: true`, so the local branch first takes any commits pushed to the PR on GitHub;
      - the prompt with the `## Requested changes` section plus the PR link and its current diff summary.
    - c. When the run ends `done`, worca has fast-forwarded the PR branch locally. Push it with
      `POST /api/push { projectDir, id: <pipelineId> }` → `{ ok, remote, branch }`. Read from
      `ui/routes/history/branches-and-push.mjs`; it only accepts runs with `sameAsSource`. Confirm with `getPull` that
      `head.sha` changed, then apply `pr_opened` (in_progress → in_review) with the payload `{ updatedPr: true }`.
    - d. `/api/push` answers 409 "not merged back" when worca couldn't fast-forward: the branch moved during the run,
      or the checkout had uncommitted changes. It answers 500 "git push failed" when the remote refused. Both go to
      Needs human, reason `PR_BRANCH_MOVED` / `PUSH_FAILED`, with Retry. Never force-push.
    - There is **no fallback to a new PR**. If the spike shows worca can't continue on an existing branch and push it,
      stop and update this plan before building this step.
13. **PR closed on GitHub without a merge**: show a "PR closed" badge and no automatic move. The ReviewPanel offers
    **Reopen PR** (`PATCH state=open`) and **Mark done**, which the engine now allows because no PR is open.
14. **UI**:
    - **AgentPanel**: state line, current step, elapsed and cost, branch, PR link, and the buttons the state allows
      (Answer, Resume, Stop, Open in worca).
    - **ReviewPanel** (from plan 5): wire up Merge and Request changes, refresh merge readiness when the drawer opens,
      and show which attempt produced the current PR head ("Updated by run 2 · requested changes").
    - **Card**: queued number, spinner with the step name, or a red "Needs you".
    - **Settings › worca**: attached/started, port, home, version, max concurrent agents, mock mode, keep running on
      quit, Open worca.
    - **OS notification** on entering Needs human or In review.

## Edge cases found while exploring

- **Two ids.** `POST /api/run` returns a live `runId` (a UUID). The durable `pipelineId` only arrives in the first
  `state` frame (`payload.id`), and every **resume makes a new runId** for the same pipeline. Persist by
  `pipeline_id`. Use `live_run_id` only for `/api/answer` and `/api/pause`, and refresh it from `hello.runs`.
- **Answers only reach a run alive in the current server process.** After a worca restart, a run that was waiting on
  a question is no longer waiting. The reconciler must show it as paused or interrupted with **Resume**, not a dead
  form.
- **worca creates a missing `projectDir`** and runs in an empty folder. The existence check in 6a is the only thing
  stopping a moved or deleted clone from producing a garbage run.
- **Never call worca from the renderer.** Its S1 guard refuses non-loopback `Origin` headers (`file://`, custom
  schemes). Everything goes through main.
- **Replayed frames.** worca replays a run's buffered events when a socket subscribes, and the hello repeats state.
  Every mapping row must be a no-op when the ticket is already where the row would put it. That is why mapping
  produces engine *actions* that the engine refuses when they don't apply, never raw status writes.
- **Other people's runs.** The same worca server also carries runs you start in worca's own UI or CLI. Ignore every
  frame and list entry without an PPM tag or a known `pipeline_id`.
- **A drain pauses runs, and worca resumes them at its next start** (`WORCA_AUTO_RESUME`). If PPM also resumes them, you
  get a double resume. Before step 6c's resume, check `hello.runs`: if the pipeline is already live, just attach.
- **Only 20 finished runs stay in the server's memory.** The reconciler must read finished runs from the DB (CLI /
  history), never from `hello`.
- **`wf_auto` asks a workflow-proposal question first** when `humanInLoop` is on. Using `wf_default` keeps the first
  question a real clarify. Make the workflow a setting later, not now.
- **The CLI path never opens PRs** ("there is no server to do it"), so PPM must always start runs through the server.
  Never use `worca --prompt` as a fallback for starting.
- **`gh` signed out or a fork without a default repo** makes worca's PR step fail *after* all the work is done. Plan
  6's health check catches most of this. The `PR_NOT_OPENED` row catches the rest without losing the branch.
- **Usage and cost limits** arrive as `paused` with a `pauseReason` (`usage_limit`, `cost_pipeline`, `cost_total`,
  `error`). Retrying in a loop burns your quota. Only a person resumes.
- **The ticket text is the agent's prompt.** Text pasted from issues or emails can contain instructions aimed at the
  agent. Keep worca's default guardrail set. Never send `allowUnguardedEngine` or a permissive guardrail from PPM.
- **Sleep and wake** drop the WebSocket silently. `powerMonitor` `resume` must trigger reconnect plus reconcile, or
  PPM shows a stale board until the next 5-minute tick.
- **GitHub refuses "request changes" on your own PR** (422). PPM must not use GitHub review states to send feedback to
  the agent. That is why step 12 starts a run instead of relying on worca's Watch PR.
- **worca never opens a PR for a run on the source branch** (docs: "runs on the source branch … never open one").
  That is exactly what step 12 needs, since the PR already exists. It also means the push is PPM's job: if PPM skips
  step 12c, the work sits on a local branch and the PR on GitHub never changes.
- **Merging code you didn't see.** A request-changes run can push to the PR while the ReviewPanel is open. Merging
  with the reviewed `head.sha` makes GitHub refuse instead of merging the newer, unseen commits.

## Acceptance criteria (mock mode, no tokens, unless noted)

- [ ] With `mockMode` on and a healthy system: drop an agent ticket on In progress. Within seconds it shows In
      progress with a step name. A clarify question moves it to Needs human; answering in PPM moves it back. When
      worca finishes, it reaches In review (mock: with `pr.open` set, record what the mock does; with the fake server,
      a PR fixture). Setting the PR to merged in the fake GitHub moves it to Done.
- [ ] Clicking "start" five times quickly creates exactly one `agent_runs` row and one worca run
      (`worca runs --tag ppm-ticket:TRV-1 --json` has one entry).
- [ ] With `maxConcurrentAgents = 1`, three Ready agent tickets start one at a time, in Ready order. Reordering Ready
      while two are queued changes which one starts next.
- [ ] Kill PPM mid-run (`kill -9`) and reopen it: the ticket shows the correct current state within 10 s, and no new
      run was started.
- [ ] Stop the worca server mid-run (`worca ui stop`). PPM shows "worca offline" without moving any ticket. When it
      comes back, the run resumes (worca's auto-resume) or shows Needs human with Resume. Never two live runs for one
      pipeline.
- [ ] A refusal from `POST /api/run`, simulated with the fake server returning 409 `engine-refused`, leaves the ticket
      in Ready with the message visible. No run row stays in `starting`.
- [ ] A fake-server test drops the HTTP response after worca accepted the run. The reconciler adopts the run by tag
      within one cycle.
- [ ] `test/agents` passes against the fake server using the spike's recorded fixtures. `e2e/agent-mock.spec.ts`
      passes against a real `worca ui` in mock mode with an isolated `WORCA_HOME`.
- [ ] Request changes on an In review ticket (fake server + fake GitHub): the same PR number gets a new head commit,
      no second PR exists, and the ticket is back in In review. The history shows both attempts.
- [ ] The Merge button on a draft PR asks to mark it ready, merges, and moves the ticket to Done. Merging on GitHub
      instead moves it to Done within one PrWatcher cycle.
- [ ] **Real run, with tokens, done once by hand**: a small bug ticket on a throwaway repo goes Ready → In progress →
      In review with a real PR on GitHub. Request changes once (the same PR gets a new commit), then Merge from PPM
      → Done.
