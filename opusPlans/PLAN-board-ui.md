# PLAN: board UI (Board, New ticket, ticket drawer, ticket lists)

## Goal

The screens from your mockup, working end to end against the workflow engine:

- the Board with its eight columns, filters, drag and drop with dimmed columns, and ordering in Backlog and Ready;
- New ticket;
- a ticket drawer with details, the available actions and the history;
- My tickets / All tickets lists.

Agent-route actions are visible but say "Agent not connected yet" until PLAN-worca-bridge lands.

## Why now

This is the product you will use every day. With the engine (plan 3) and the design primitives (plan 4) in place it
is mostly composition. Building it before the bridge means the bridge only has to fill one panel and push status
changes; the board already reacts to them.

## Depends on

PLAN-ticket-workflow-engine, PLAN-design-foundation.

## Files to create or change

```
src/renderer/
  app/App.tsx                       # top bar per mockup: logo, space switcher, nav, New ticket, bell (count only), EN/BG, theme, avatar
  app/router.tsx                    # #/board, #/board/backlog, #/tickets/mine, #/tickets/all, #/design ; ?ticket=KEY opens the drawer
  data/queries.ts                   # TanStack Query hooks over PpmApi; subscribes to tickets.changed to invalidate
  data/filters.ts                   # filters <-> URL query (system, type, requester, owner, mine)
  features/board/BoardPage.tsx      # sub-tabs Board | Review queue (disabled, "soon") | Backlog
  features/board/Board.tsx          # dnd-kit DndContext, horizontal scroller, auto-scroll
  features/board/Column.tsx         # header (dot, label, count), droppable, dimmed state + reason tooltip
  features/board/TicketCard.tsx     # key, title (2-line clamp), system chip, type icon, route badge, owner avatar, agent slot
  features/board/MoveToMenu.tsx     # keyboard/a11y alternative to drag: lists dropTargets
  features/board/ActionInputDialog.tsx  # text for ask_for_info / answered / rework / request_changes
  features/board/BacklogList.tsx    # the Backlog sub-tab: ranked list, drag to reorder
  features/new-ticket/NewTicketDialog.tsx
  features/ticket/TicketDrawer.tsx  # fields, markdown description, action buttons, history, AgentPanel slot
  features/ticket/History.tsx       # ticket_events timeline
  features/ticket/AgentPanel.tsx    # placeholder ("Agent not connected yet") — filled by plan 7
  features/ticket/ReviewPanel.tsx   # In review: PR summary + Merge / Request changes — wired up by plan 7
  features/tickets/TicketTable.tsx  # My tickets / All tickets: sortable table, same filters
  lib/markdown.tsx                  # react-markdown, no raw HTML, links → main process openExternal
src/shared/api.ts                   # + spaces.list, systems.list (read-only here), tickets.requestAgentStart (stub)
src/main/ipc/handlers/tickets.ts    # requestAgentStart returns { ok:false, code:'AGENT_NOT_CONFIGURED' } until plan 7
e2e/board.spec.ts                   # Playwright against dev:web (mock) + one Electron smoke
test/renderer/*.test.tsx            # vitest + testing-library with the mock API
```

## Implementation order

1. **Data layer**: TanStack Query hooks over `PpmApi`. On `tickets.changed { ticketId, version }`, refetch only that
   ticket and patch the board cache. Don't refetch the whole board on every event.
2. **Top bar and space switcher**. The switcher lists spaces, and the choice is stored in settings. A first-run space
   ("Default", key from the name) is created when none exists. The bell shows a count only (deferred feature) and is
   hidden when zero.
3. **Board, static**: eight columns in diagram order. Rejected is hidden behind a "Show rejected" toggle.
   - Columns are 288 px wide, and the board scrolls horizontally: 8 × 288 px is wider than a 1920 px screen.
   - Each header shows a dot, a label and a count pill.
   - Empty columns show the dashed "No tickets" slot from the mockup.
   - Backlog and Ready sort by rank, the other columns by `updated_at` DESC.
   - Done shows the last 14 days, with "Show older".
4. **Filters**: All systems / All types / Requester / Owner / Mine, stored in the URL so a reload keeps them. Counts
   show the filtered number. The tooltip on a count shows the total when a filter hides cards.
5. **Drag and drop** with dnd-kit (pointer and keyboard sensors):
   - On drag start, call `board.dropTargets(ticket, me, ctx)`. Columns not in the result are dimmed, and their tooltip
     gives the refusal reason from the engine.
   - **Drop on a column**: look up the action. If it `requires` text, open `ActionInputDialog`. Then call
     `tickets.transition` with `expectedVersion`.
   - Show the card moved straight away. Roll back and show a toast on an error. On `conflict`, re-read the ticket and
     say "Changed while you were dragging".
   - **Drop in the same column**: reorder (Backlog and Ready only) through `tickets.reorder`. Elsewhere it does nothing.
   - **Agent-route card dropped on In progress**: call `tickets.requestAgentStart` and keep the card in Ready with a
     "Starting…" state until the call answers. Until plan 7 it answers `AGENT_NOT_CONFIGURED`, shown as a toast.
   - **Card with an open PR dropped on Done**: open a confirm dialog, "Merge PR #12 into main (squash)?". Keep the
     card in In review with "Merging…" until the merge is confirmed. Never move it ahead of time. Until plan 7 this
     answers `AGENT_NOT_CONFIGURED`.
   - Auto-scroll the board when dragging near its left or right edge.
6. **MoveToMenu**: the same targets as a menu on each card (keyboard: focus a card, press `M`). Screen-reader users
   must be able to move cards without dragging.
7. **New ticket dialog**:
   - Fields: title, description (markdown, with a preview tab), type, system, route (Agent / Person). For Agent, also
     "Let the agent ask questions first" (default on) and "Open the PR as" ready or draft (default ready, because
     you review and merge from PPM).
   - The system select lists the space's systems. With none, it links to Settings › Systems (plan 6) and Agent stays
     selectable, but the ticket can't be marked ready until a system exists (engine guard).
   - Ctrl/Cmd+Enter submits. Closing with unsaved text asks for confirmation.
   - The new ticket starts in Submitted.
8. **Ticket drawer** (`?ticket=TRV-12`):
   - Editable fields (title, description, type, system, route until In progress).
   - The engine's `availableActions` as buttons, with the same input dialog.
   - History from `ticket_events`, newest first, showing actor and role.
   - The `AgentPanel` placeholder.
   - For In review, a `ReviewPanel` laid out now and wired up in plan 7:
     - the PR title and link, +/− and file count, checks, and the merge readiness reasons;
     - **Merge** (with the merge method) and **Request changes** (feedback dialog: "What should the agent change?").
     - Merge stays disabled with the reason shown while `canMerge` is false.
   - Esc closes it and focus returns to the card.
9. **Backlog sub-tab**: the same tickets as the Backlog column, as a full-width ranked list with drag to reorder and
   bulk "Mark ready". It is the comfortable place to prioritise.
10. **My tickets / All tickets**: a sortable table with the same filters. "Mine" = requester or owner is me.
11. **Review with impeccable**: `/impeccable critique the board`, then `/impeccable audit the board` (with `dev:web`
    running). Fix P0 and P1. Then run `/impeccable document` to refresh `DESIGN.md` from the real components.

## Edge cases found while exploring

- **The card changes under the drag.** Plan 7 can move a ticket to Needs human by a worca event while you hold the
  card. The drop must send `expectedVersion` from drag start, not the latest version, so the engine refuses a move
  based on stale state.
- **Order in Ready is the agent queue order.** Plan 7 starts the top agent-route card in Ready first when a slot frees
  up. Say so in the Ready column's header tooltip, so reordering is understood as reprioritising agent work.
- **The two Ready boxes in the diagram are one column on the board.** The route badge on every card is the only thing
  that tells them apart. Make it visible at a glance (an icon plus "Agent"/"Person"), not just colour.
- **Dimmed columns still scroll and still show their cards.** Only the drop is disabled. Don't use `pointer-events:
  none` on the whole column, or auto-scroll and tooltips break.
- **Markdown is untrusted input** (it may be pasted from anywhere and is later sent to the agent). Render it without
  raw HTML. Links go through the main process's allow-listed `openExternal`, never `window.open`.
- **Long Bulgarian labels** ("Нужна е информация", "В процес на преглед") in 288 px headers: ellipsize the label,
  never the count.
- **Done grows forever.** Without the 14-day window the column slows the board within weeks of real use.
- **Clicking a card vs dragging it**: use a small activation distance (≈ 6 px) on the pointer sensor, or every click
  becomes a tiny drag and the drawer never opens.
- **Focus management**: after a drop that opened `ActionInputDialog`, cancelling must put the card back and return
  focus to it.

## Acceptance criteria

- [ ] In `dev:web`: create a ticket. Drag it Submitted → Backlog (approve) → Ready (mark ready) → In progress (person
      route: start work) → In review → Done. The drawer's history lists all five transitions with role A.
- [ ] While dragging an agent-route card from Backlog, every column except Needs info and Ready is dimmed, and
      hovering a dimmed column shows the reason.
- [ ] Dropping on Needs info opens the question dialog. An empty or whitespace-only question can't be submitted.
- [ ] Reordering 3 cards in Backlog persists across an Electron restart.
- [ ] A test fires a fake `tickets.changed` with a higher version during a drag. The drop then shows "Changed while
      you were dragging" and the card ends where the server says.
- [ ] Every board action can be done with the keyboard alone: Tab to a card, `M`, pick a column, confirm. A Playwright
      test proves it.
- [ ] Filters survive reload. "Mine" shows only tickets where I am requester or owner.
- [ ] `/impeccable audit the board` reports no P0 or P1 findings. `npx impeccable detect` on `#/board` exits 0.
- [ ] EN ↔ BG and dark ↔ light: no clipped counts or overlapping text at 1280 × 800.
