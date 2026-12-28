# PVS Project Management (PPM): implementation plans (index)

PVS Project Management (PPM) is a local desktop app (Electron) for tickets across your GitHub repos. A ticket on
the agent route is handed to **worca**, which runs Clarify → Plan → Implement → Review in its own worktree and opens a
PR. PPM follows the run to In review, where you decide whether to merge or send it back with feedback.

Every worca fact in these plans was checked against `worca-org/worca` @ `f09b323` (package `@worca/app` 1.22.0,
2026-12-07). Facts marked **[spike]** could not be run live while the plans were written, so PLAN-worca-contract-spike
confirms them on your machine before anything depends on them.

## Order

| # | Plan | Depends on | Size (Opus 5.5 sessions) | Why it is high leverage |
|---|------|-----------|-----------------|-------------------------|
| 1 | [PLAN-worca-contract-spike.md](PLAN-worca-contract-spike.md) | — | 1 | Confirms the only risky dependency, and records the fixtures every later test replays. If it fails, the bridge design changes, not the whole app. |
| 2 | [PLAN-app-foundation.md](PLAN-app-foundation.md) | — | 1–2 | Shell, typed IPC, DB, PATH fix, browser-runnable renderer. Every later plan builds on it. |
| 3 | [PLAN-ticket-workflow-engine.md](PLAN-ticket-workflow-engine.md) | 2 | 1 | The Workflow diagram as one pure, tested module. The board, drag rules and agent sync all call it. |
| 4 | [PLAN-design-foundation.md](PLAN-design-foundation.md) | 2 | 1 | Tokens from your screenshots, impeccable set up, detector in CI. Prevents UI rework later. |
| 5 | [PLAN-board-ui.md](PLAN-board-ui.md) | 3, 4 | 2–3 | The visible product: board, New ticket, ticket drawer. Works end to end with manual moves before agents exist. |
| 6 | [PLAN-github-systems.md](PLAN-github-systems.md) | 2, 3 | 1–2 | Lists your personal repos (never organisation repos) and turns chosen ones into "systems" that worca knows. |
| 7 | [PLAN-worca-bridge.md](PLAN-worca-bridge.md) (built; the real run with tokens is still to do by hand) | 1, 3, 6 | 2–3 | The core value: Ready → agent run → Needs human / In review → Done, surviving restarts. |
| 8 | [PLAN-workflow-page.md](PLAN-workflow-page.md) (built) | 3, 4 | 1 | The rules as one live diagram, generated from the action table, so it can't drift from what the app allows. |

Plan 4 can run in parallel with 3, and plan 6 with 4 and 5 once 3 is done. Plan 1 can run at any time before 7, ideally first.

## Assumptions (change these before starting if they are wrong)

1. **One person, one machine.** You hold every role (Requester, Approver, Owner). Roles are stored on each
   transition for audit and drive which actions are shown, but there is no sign-in. Multi-user would need a server
   and is out of scope.
2. **One ticket = one system (repo)**. Multi-repo tickets map to worca *workspaces* and come later.
3. **"Space" = the top-left switcher** ("Travelmc"): a named group of systems with its own ticket key prefix.
4. **worca is installed globally** (`npm i -g @worca/app`) and Claude Code is signed in. PPM never bundles worca.
5. **Both languages from day one**: EN and BG strings live in files from the start (the weekly report in your
   screenshot is in Bulgarian).

## Confirmed decisions

- **Answered (Needs info → Submitted)**: after the requester answers, the ticket goes back to Submitted and needs
  approval again, even if it was already in Backlog or Ready.
- **Needs human → In progress**: answering the agent's question inside PPM sends the agent back to work. This arrow
  is added to the diagram.
- **The PR and the merge decision**:
  - When the agent finishes, worca opens a PR (ready for review by default) and the ticket moves to **In review**.
  - **You decide whether to merge**, either with the **Merge** button in PPM or on GitHub. Both move the ticket to
    Done, and PPM notices a merge made on GitHub.
  - **Not merging = Request changes**: you write what to change, the PR stays open, and the agent works again **on the
    same PR branch**. The ticket returns to In review when the new commits are pushed.
  - Manual "Mark done" stays only for tickets without an open PR (person route, or a PR closed on GitHub), so Done
    never leaves a PR hanging.

## Deferred (not planned yet)

Weekly report (LLM summary), notifications bell, What's new, Review queue tab, person-route
time tracking, multi-repo tickets, packaging and auto-update.

## How to use these with Opus 5.5

Give Claude Code one plan per session in the `ppm` repo ("Implement PLAN-x.md; stop at each acceptance criterion and
show evidence"). Each plan is self-contained. Each one names exact files, the order to build them in, and checks you
can run yourself. Once PPM is far enough along you can also feed a plan to worca: `worca --file PLAN-x.md` (worca
reads a markdown brief as the prompt).
