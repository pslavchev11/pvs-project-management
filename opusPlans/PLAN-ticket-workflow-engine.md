# PLAN: ticket workflow engine

## Goal

Turn your Workflow diagram into one pure TypeScript module, plus the ticket storage and service around it. The module
holds the statuses, the transitions, who may take each one, and on which route. It answers three questions for the
rest of the app:

- Which actions can this person take on this ticket now?
- Which board columns can this card be dropped on? (The rest are dimmed.)
- Apply this action: what is the new state, and which event is recorded?

## Why now

The board (plan 5) and the agent bridge (plan 7) both change ticket status. If each one encodes the rules itself,
they drift apart, and the board lets you drop cards where the agent sync then fails. With one engine and one service
that every change goes through, a rule changes in one place and is tested once.

## Depends on

PLAN-app-foundation.

## The model, as read from the diagram

Statuses: `submitted, needs_info, backlog, ready, in_progress, needs_human, in_review, done, rejected`.
Route: `agent | person`. A ticket has a route from creation ("Who does this?"), editable until it is In progress.
`needs_human` exists only on the agent route.

Roles: `R` requester, `A` approver, `O` owner. Actor kinds: `human`, `agent` (worca), `system` (GitHub sync).

| Action | From → To | Who | Route | Notes |
|---|---|---|---|---|
| `approve` | submitted → backlog | A | any | |
| `reject` | submitted → rejected | A | any | |
| `reopen` | rejected → submitted | A | any | |
| `ask_for_info` | submitted / backlog / ready → needs_info | A | ready: agent only (as drawn) | requires a question text |
| `answered` | needs_info → submitted | R, A | any | requires answer text; re-approval needed (**confirmed**) |
| `mark_ready` | backlog → ready | A | any | agent route needs a worca-ready system (guard) |
| `back_to_backlog` | ready → backlog | A | any | |
| `agent_starts` | ready → in_progress | agent (requested by A) | agent | status changes only after the run really started (plan 7) |
| `stuck_ask_human` | in_progress → needs_human | agent | agent | |
| `agent_answered` | needs_human → in_progress | A | agent | added to the diagram (**confirmed**) |
| `retry` | needs_human → ready | A | agent | |
| `rework` | needs_human → needs_info | A | agent | requires a question text |
| `pr_opened` | in_progress → in_review | agent | agent | |
| `start_work` | ready → in_progress | A, O | person | |
| `send_to_review` | in_progress → in_review | A, O | person | |
| `merge_pr` | in_review → done | A | any with an open PR | the **Merge** button; plan 7 merges on GitHub first and applies this only after GitHub confirms |
| `pr_merged` | in_review → done | system | any with a PR | you merged on GitHub; PPM noticed (**confirmed**) |
| `request_changes` | in_review → ready | A | any | requires feedback text; route kept. On the agent route **the PR stays open** and the next run works on the same PR branch (**confirmed**) |
| `mark_done` | in_review → done | A, O | any | only when the ticket has **no open PR** (person route, or a PR closed on GitHub). Otherwise Done comes only from a merge |

The confirmed decisions are listed in PLANS.md. Each one is a single row in this table, easy to change later.

`merge_pr` and `mark_done` need a ticket context the engine can read without I/O: `ctx.pr = { state: 'open' | 'closed' | 'merged' | null }`.
Plan 7 fills it in. Until then it is `null`, so `merge_pr` is never available and `mark_done` always is.

## Files to create or change

```
src/shared/workflow/
  statuses.ts        # Status, Route, Role, ActorKind unions + display order for columns
  actions.ts         # the table above as data: { id, from[], to, roles[], actorKinds[], routes[], requires[] }
  guards.ts          # pure predicates on a context (e.g. agentRouteReady(system))
  machine.ts         # availableActions(ticket, actor, ctx); apply(ticket, actionId, input, actor, ctx) → { next, event } | error
  board.ts           # dropTargets(ticket, actor, ctx) → Map<Status, ActionId> ; humanActionFor(from, to, route, ctx)
  rank.ts            # fractional index helpers (wrap the `fractional-indexing` package)
src/main/db/migrations/0002_tickets.sql
src/main/tickets/repo.ts       # SQL only
src/main/tickets/service.ts    # create / update / transition / reorder in one transaction each; emits tickets.changed
src/main/ipc/handlers/tickets.ts
src/shared/api.ts              # + tickets.list, tickets.get, tickets.create, tickets.update, tickets.transition,
                               #   tickets.reorder, tickets.events ; event tickets.changed
src/renderer/api/mock.ts       # implement the same calls by importing src/shared/workflow (no duplicate rules)
test/workflow/actions.test.ts  # table-driven: one case per row above + negative cases
test/workflow/board.test.ts
test/tickets/service.test.ts   # against a real temp DB
```

### Schema (0002_tickets.sql)

```sql
CREATE TABLE spaces (id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE CHECK (key GLOB '[A-Z]*' AND length(key) BETWEEN 2 AND 6),
  name TEXT NOT NULL, next_number INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
-- minimal; PLAN-github-systems adds GitHub/clone/worca columns in its own migration
CREATE TABLE systems (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id), name TEXT NOT NULL,
  created_at TEXT NOT NULL, UNIQUE (space_id, name));
CREATE TABLE tickets (
  id TEXT PRIMARY KEY,                       -- uuid
  space_id TEXT NOT NULL REFERENCES spaces(id),
  number INTEGER NOT NULL,                   -- key = spaces.key || '-' || number
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description_md TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK (type IN ('feature','bug','improvement','chore')),
  status TEXT NOT NULL,
  route TEXT NOT NULL CHECK (route IN ('agent','person')),
  system_id TEXT REFERENCES systems(id),
  requester TEXT NOT NULL, owner TEXT,
  rank TEXT,                                 -- fractional index; only used in backlog/ready
  agent_ask_questions INTEGER NOT NULL DEFAULT 1,
  agent_pr_mode TEXT NOT NULL DEFAULT 'ready' CHECK (agent_pr_mode IN ('draft','ready')),
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (space_id, number)
);
CREATE INDEX tickets_board ON tickets(space_id, status, rank);
CREATE TABLE ticket_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id TEXT NOT NULL REFERENCES tickets(id),
  at TEXT NOT NULL, actor_kind TEXT NOT NULL, actor TEXT NOT NULL, role TEXT,
  action TEXT NOT NULL, from_status TEXT, to_status TEXT, payload_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX ticket_events_ticket ON ticket_events(ticket_id, id);
```

## Implementation order

1. `statuses.ts` and `actions.ts` as plain data. Write `actions.test.ts` first, with one case per table row (allowed)
   and, for each row, one wrong-role and one wrong-route case (refused, with a specific error code).
2. `guards.ts`: `agentRouteReady(system)` returns `{ ok, reason }` and reads `system.health.ready`. Until
   PLAN-github-systems adds health, a missing value means **not ready** (reason `NOT_CONFIGURED`). The browser mock
   seeds two ready systems and one not-ready system, so both paths can be seen.
3. `machine.ts`: `availableActions` filters the table by status, route, role, actor kind and guards. `apply` checks the
   action is available, validates `requires` (question, answer or feedback text, all non-empty after trim), and returns
   the next ticket plus an event. No I/O, no clock: the caller passes `now`.
4. `board.ts`:
   - `dropTargets` maps each column the user may drop on to the human action that gets there. Only `actorKind: human`
     actions count, plus `agent_starts`, which a human requests by dropping an agent-route card on In progress.
   - `humanActionFor(from, to, route, ctx)` must be unambiguous. In review → Done has two human actions (`merge_pr`,
     `mark_done`), but their guards exclude each other through `ctx.pr`. Write a test that loops over every
     (from, to, route) × every `ctx.pr` state and fails if more than one human action passes its guards.
5. `rank.ts` + the reorder rules:
   - Only Backlog and Ready have a manual order.
   - Entering one of them places the card at the bottom, or at the drop position if given.
   - Leaving clears `rank`.
   - Other columns sort by `updated_at` DESC.
6. Migration, `repo.ts`, then `service.ts`:
   - `create` takes the space's `next_number` and increments it in the **same transaction**. Status `submitted`.
   - `transition(ticketId, actionId, input, actor, expectedVersion)` reads the row, runs `machine.apply`, then
     `UPDATE … SET …, version = version + 1 WHERE id = ? AND version = ?`. Zero rows changed → `conflict` error with
     the current ticket. Then insert the event and commit.
   - After commit, push `tickets.changed { ticketId, version }` to the renderer.
7. IPC handlers and api.ts entries, validated with zod.
8. Mock API: import the same `machine` and `board` modules so the browser mock enforces the same rules.

## Edge cases found while exploring

- **Agent and human race on the same ticket.** worca can move a ticket to `needs_human` while you drag it to Backlog.
  Optimistic `version` checks are what stop the second write from silently overwriting the first. The board must
  handle `conflict` by refreshing the card, not by retrying.
- **Dropping a card on In progress means two different things**: for a person-route card it is `start_work`; for an
  agent-route card it *requests* `agent_starts`, and the status stays `ready` until plan 7 confirms the run started.
  The engine must not mark an agent card as In progress on the drop.
- **Ready holds both routes in one board column**, but the diagram draws two Ready boxes. `mark_ready` therefore uses
  the ticket's stored `route`. The card shows a small route badge (agent / person).
- **"Answered" goes back to Submitted** even for a ticket that was in Ready (confirmed). Re-approval is then needed.
  Tests must cover this, so a change of mind later is a deliberate one-row edit.
- **The diagram is cut off at the bottom.** There are two boxes below Submitted and Done whose names aren't visible:
  one has the Reject/Reopen arrows, the other shows the count "3". The plan assumes the first is `rejected` and leaves
  the second out. Confirm with the full diagram before building plan 5.
- **Done must not leave a PR hanging.** Without the `mark_done` rule, you could close an agent ticket while its PR
  stays open on GitHub, and a later merge would then find a ticket that is already Done. `pr_merged` on a Done ticket
  must be a silent no-op, not an error.
- **The Merge drop is not optimistic.** Dropping an In review card on Done (agent route) means "merge this PR".
  The card stays in In review with "Merging…" until GitHub confirms, because GitHub can refuse (conflicts, failing
  checks, branch protection).
- **Ticket numbers must never repeat**, even if a ticket is deleted. Keep `next_number` on the space, not `MAX(number)+1`.
- **Strings with only whitespace** count as empty for the required question, answer or feedback fields.
- **Event log is append-only.** No code path updates or deletes `ticket_events`; plan 5's ticket history and the future
  weekly report read it.

## Acceptance criteria

- [ ] `npm test -- workflow` passes. It includes one positive case per table row (19), at least 36 negative cases, and
      the "no ambiguous drop" exhaustive test.
- [ ] `dropTargets` for an agent-route card in `backlog`, acting as A, with a worca-ready system, returns exactly
      `{ needs_info, ready }`. Without a worca-ready system it returns `{ needs_info }`, and `ready` comes back as
      refused with the reason (for the tooltip on the dimmed column).
- [ ] Two concurrent `transition` calls with the same `expectedVersion` (`Promise.all` in a test): one succeeds and
      the other returns `conflict`. The event table has exactly one new row.
- [ ] Creating 50 tickets concurrently in one space yields numbers 1–50 with no gaps or duplicates.
- [ ] With `ctx.pr.state = 'open'`, `mark_done` is refused with a reason and `merge_pr` is offered. With
      `'closed'`, `mark_done` is offered and `merge_pr` is not.
- [ ] Reordering in Backlog survives an app restart (rank persisted). Moving a card to In progress clears its rank.
- [ ] The browser mock (`dev:web`) refuses the same moves as the Electron build. Check one wrong-route move by hand
      in each.
