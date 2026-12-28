# PLAN: Workflow page

## Goal

Replace the "Nothing here yet" placeholder on **Workflow** with the live diagram from your design. It shows:

- every status as a box with a one-line description and **a live count** of tickets in the current space;
- the agent area ("Done by an agent", dashed amber) and the person area ("Done by a person", dashed green);
- every move between statuses as a labelled arrow with **who can do it** (R / A / O badges, or the robot for agent
  moves);
- **"Show me what I do as"**: Requester / Approver / Admin. Highlights the moves that role makes and dims the rest;
- **"Follow a ticket"**: Agent route / Person route. A step-by-step walkthrough of a ticket's normal path, one caption
  per step;
- clicking a box opens the ticket list filtered to that step. Clicking an arrow explains the move and where to do it.

## Why this matters

The Board shows *where tickets are*. This page shows *how they move and who moves them*. It is also the only place the
rules from PLAN-ticket-workflow-engine are visible as a whole. The core rule of this plan: **the diagram is generated
from the engine's action table** (`src/shared/workflow/actions.ts`), so it can never show a move the app would refuse,
or miss one it allows.

## Depends on

- PLAN-app-foundation (shell, IPC, i18n, mock API): done, per your screenshot.
- PLAN-ticket-workflow-engine (the action table, statuses and roles). **If it isn't built yet, build it first.** This
  page only reads its data.
- PLAN-design-foundation (tokens: status colours, `group-agent-bg`, `group-person-bg`, `accent`).

PLAN-worca-bridge is **not** needed. Agent moves are drawn from the table whether or not agents are connected.

## The diagram, as the engine defines it (after your confirmed decisions)

Boxes: one per status, and **two each** for Ready and In progress (agent and person), as in your design. That makes 11:

| Box | Area |
|---|---|
| Submitted, Needs info, Backlog, Rejected | none |
| Ready (agent), In progress (agent), Needs human | Done by an agent |
| Ready (person), In progress (person) | Done by a person |
| In review, Done | none |

Arrows, generated from the action table. An action with several `from` statuses gets one arrow per `from`. An action
allowed on `any` route gets one arrow per route box.

| Arrow | From → To | Badge |
|---|---|---|
| Approve | Submitted → Backlog | A |
| Reject | Submitted → Rejected | A |
| Reopen | Rejected → Submitted | A |
| Ask for info | Submitted, Backlog, Ready (agent) → Needs info | A |
| Answered | Needs info → Submitted | R A |
| Mark ready | Backlog → Ready (agent), Ready (person) | A |
| Back to backlog | Ready (agent), Ready (person) → Backlog | A |
| Agent starts | Ready (agent) → In progress (agent) | robot |
| Stuck: ask a human | In progress (agent) → Needs human | robot |
| **Answered by you** | Needs human → In progress (agent) | A *(confirmed, new arrow)* |
| Retry | Needs human → Ready (agent) | A |
| Rework | Needs human → Needs info | A |
| Pull request opened | In progress (agent) → In review | robot |
| Start work | Ready (person) → In progress (person) | A O |
| Send to review | In progress (person) → In review | A O |
| Request changes | In review → Ready (agent), Ready (person) | A |
| **Merge** | In review → Done | A *(confirmed, new arrow)* |
| **Merged on GitHub** | In review → Done | system *(confirmed, new arrow)* |
| Mark done | In review → Done | A O, with the note "only when no PR is open" |

## Files to create or change

Paths follow the earlier plans. **Step 0** checks them against the repo.

```
src/shared/workflow/layout.ts         # NEW: box positions, areas, arrow anchors + label offsets, walkthrough routes
src/shared/workflow/graph.ts          # NEW: pure buildWorkflowGraph(actions, layout) → { nodes, edges, groups }
src/shared/workflow/actions.ts        # READ ONLY (add a labelKey per action only if it doesn't exist yet)
src/shared/api.ts                     # + tickets.counts(spaceId) → { [nodeId]: number }
src/main/tickets/repo.ts              # + countByStatusAndRoute(spaceId): one GROUP BY query
src/main/ipc/handlers/tickets.ts      # + tickets.counts handler
src/renderer/api/mock.ts              # + tickets.counts from the mock's tickets
src/renderer/features/workflow/
  WorkflowPage.tsx                    # header, intro line, lens + walkthrough controls, canvas / list switch
  WorkflowCanvas.tsx                  # @xyflow/react canvas: fixed layout, fit to view, zoom controls, no node dragging
  StatusNode.tsx                      # box: icon, label, description, count badge, focus ring
  AreaNode.tsx                        # dashed "Done by an agent" / "Done by a person" areas
  ActionEdge.tsx                      # arrow + label pill + role badges (or robot / system icon)
  RoleLens.tsx                        # Requester / Approver / Admin segmented control
  RouteWalkthrough.tsx                # Agent route / Person route: Back · Play/Pause · Next + caption
  ArrowDetails.tsx                    # popover: what the move does, who, required text, where to do it in the app
  TransitionsTable.tsx                # "List view": the same arrows as a table (accessible alternative)
  useWorkflowCounts.ts                # tickets.counts + live refresh on tickets.changed (debounced)
src/renderer/app/router.tsx           # #/workflow → WorkflowPage (replaces the placeholder)
src/renderer/data/filters.ts          # + status and route filters in the URL
src/renderer/features/tickets/TicketTable.tsx   # honour ?status=…&route=… so clicking a box lands on a filtered list
src/renderer/i18n/en.json, bg.json    # + workflow.* keys (below)
test/workflow/graph.test.ts
test/renderer/workflow-page.test.tsx
e2e/workflow.spec.ts
```

New dependency: `@xyflow/react` (React Flow). It handles pan, zoom, fit-to-view, custom nodes and edges, and keyboard
focus, and it renders plain SVG/DOM, so the design tokens and impeccable's detector apply as usual.

## Implementation order

0. **Confirm the ground.** Open the repo and check that `src/shared/workflow/actions.ts` exists and exports the action
   table with `from[]`, `to`, `roles[]`, `actorKinds[]` and `routes[]`, and that it includes `agent_answered`,
   `merge_pr` and `pr_merged`. If anything differs, adapt the paths in this plan, not the engine. If the engine is
   missing, stop: PLAN-ticket-workflow-engine comes first.
1. **`layout.ts` (data only):**
   - `nodes`: 11 entries `{ id, status, route?, x, y }`, with ids like `ready@agent`. Positions copy your design: left
     column Needs info / Submitted / Rejected, then Backlog, the two areas in the middle, then In review and Done.
   - `areas`: two rectangles: agent (Ready, In progress, Needs human) and person (Ready, In progress).
   - `edges`: keyed `"<actionId>:<fromNodeId>-><toNodeId>"`, each with `sourceSide`, `targetSide`, optional
     `labelOffset {dx, dy}` and optional `bend`. Your design overlaps several labels ("Ask for info" twice, "Mark ready"
     twice), so offset them here.
   - `walkthroughs`: `agent` = approve → mark_ready → agent_starts → pr_opened → merge_pr. `person` = approve →
     mark_ready → start_work → send_to_review → mark_done. Each step has a caption key.
2. **`graph.ts` (pure, no React):** `buildWorkflowGraph(actions, layout)` expands each action into arrows: per `from`,
   and for `routes: any` per route box, using the route box ids for Ready and In progress. It attaches role badges and
   actor kind, and throws a clear error when an arrow has no layout entry or a layout entry matches no arrow.
3. **`graph.test.ts`.** This test is what keeps the diagram honest:
   - every action in the engine table yields at least one arrow;
   - every arrow has a layout entry and every layout entry is used (no stale arrows);
   - the arrow list equals the table above (snapshot of `from → to · badge`);
   - every walkthrough step is a real arrow, and consecutive steps connect;
   - no two arrows share both label position and target.
4. **Counts:**
   - `countByStatusAndRoute(spaceId)` is
     `SELECT status, route, COUNT(*) … WHERE space_id = ? GROUP BY status, route`, mapped to node ids: Ready and In
     progress by route, the rest by status.
   - Expose it as `tickets.counts`, and in the mock.
   - `useWorkflowCounts` refetches on `tickets.changed`, debounced 300 ms, and on space switch.
5. **Canvas:**
   - `WorkflowCanvas` renders `StatusNode`, `AreaNode` and `ActionEdge` with `nodesDraggable={false}`,
     `nodesConnectable={false}` and `elementsSelectable` on for focus.
   - It fits to view on load and on window resize, with zoom limits 0.5–1.5 and +/−/fit buttons.
   - Agent arrows are dashed amber with a robot icon; the system arrow ("Merged on GitHub") is dotted with a GitHub
     icon; human arrows are solid `accent`.
6. **StatusNode:**
   - **Icons:** use status icons from the app's icon set (e.g. Lucide), tinted with the status colour, instead of the
     emoji in your mockup (reason under edge cases).
   - **Label:** dot + label (never colour alone), plus the one-line description from i18n.
   - **Count badge** at the top-right, with `tabular-nums`. Zero shows "0" in muted style.
   - **Done and Rejected** count all-time; the tooltip says so.
7. **RoleLens:**
   - **Requester** highlights arrows whose roles include R, **Approver** those with A, **Admin** all human arrows.
   - Dimmed arrows drop to 25 % opacity but stay hoverable.
   - Agent and system arrows are never dimmed: they show what happens without you.
   - The choice is stored in settings. Default: **Admin**, because you hold every role.
8. **RouteWalkthrough:**
   - Choosing a route dims everything except that route's boxes and arrows, then steps through them, highlighting the
     current arrow and showing its caption, e.g. "The agent opens a pull request. The ticket waits in In review for
     your decision."
   - Play advances every 2.5 s. Back, Next and Esc (exit) work from the keyboard.
   - With `prefers-reduced-motion`, there is no autoplay and no moving dot: steps change only on Next or Back.
9. **ArrowDetails:**
   - Click or Enter on an arrow opens a popover. It shows: what the move does, who may do it, any text it requires
     (question, answer, feedback), any condition ("only when no PR is open"), and **where to do it**, e.g. "Drag the
     card from Backlog to Ready on the Board, or use Mark ready in the ticket panel".
   - Agent arrows say what triggers them (e.g. "worca finished and the PR is open").
10. **Box click:** go to `#/tickets/all?status=<status>&route=<route?>`. `filters.ts` and `TicketTable` must
    honour those params. Middle-click or Ctrl+click is not needed (single window).
11. **List view:**
    - A "Diagram | List" switch shows `TransitionsTable` with columns From, Move, To, Who and Condition, built from the
      same `buildWorkflowGraph` output.
    - This is the screen-reader and small-window alternative. The canvas gets `aria-describedby` pointing to it.
12. **i18n (EN + BG)**, all under `workflow.*`:
    - page title and intro ("How a ticket moves through PPM. The numbers show how many tickets are at each step right
      now.");
    - box labels and descriptions, arrow labels, walkthrough captions, area titles, lens and route labels;
    - `role.short.*` and `role.long.*`.
13. **Review:** with `dev:web`, run `/impeccable critique the workflow page` and `/impeccable audit the workflow page`.
    Fix P0/P1, then `npx impeccable detect http://localhost:5173/#/workflow`.

## Edge cases found while planning

- **Role letters collide in Bulgarian.** Requester / Approver / Owner = R / A / O in English. The natural Bulgarian
  words are Заявител / Одобряващ / Отговорник or Собственик, and "Одобряващ" and "Отговорник" both start with О.
  Badge letters must come from their own i18n keys (`role.short.requester` etc.), chosen to be distinct: З / О / С
  (Собственик). A unit test must fail when two short role labels in one language are equal.
- **Three arrows go from In review to Done**: Merge, Merged on GitHub and Mark done. Draw them as three parallel
  arrows with separate anchors. Otherwise they stack into one line and the "only when no PR is open" condition on Mark
  done is invisible.
- **Parallel opposite arrows**: Submitted ↔ Needs info and Ready ↔ Backlog go both ways. Give each direction its own
  anchor side in `layout.ts`, as your design does with the two vertical lines.
- **"Request changes" goes to both Ready boxes**, because the engine allows it on either route. Your mockup draws only
  the agent one. Draw both, the person one lighter, rather than hiding a move the app allows.
- **Emoji render differently per OS.** Your machine is Windows, where emoji come from Segoe UI Emoji and look
  different from macOS. impeccable's audit also tends to flag emoji used as icons. Using the app's own icon set keeps
  the page consistent with the Board.
- **Counts are per space.** Switching the top-left space must refetch. A count must never mix spaces.
- **Live updates without flicker.** An agent run can move several tickets in quick succession. Debounce, and animate
  only the number (no layout shift). Under reduced motion, don't animate at all.
- **Don't let users drag boxes.** React Flow allows it by default. A dragged layout is lost on reload and overlaps
  labels.
- **Small windows.** The design is about 1,900 px wide. At 1,280 × 800 fit-to-view makes the text too small to read,
  so clamp the zoom at 0.5 and let the canvas pan. Below 900 px wide, open in List view by default.
- **Theme.** Area backgrounds, dashed borders and arrow colours come from tokens, with light-theme values, so the
  diagram doesn't become a dark block in the light theme.
- **React Flow attribution.** The library shows a small "React Flow" link by default. Its licence (MIT) allows hiding
  it with `proOptions.hideAttribution`. Keep or hide it as you prefer; it's a deliberate choice, not an accident.
- **Diagram vs engine drift is the main risk.** If someone changes a rule in `actions.ts` (as you did with the merge
  decision), `graph.test.ts` must fail until `layout.ts` is updated. Never let `graph.ts` fall back to placing an
  unknown arrow automatically.

## Acceptance criteria

- [ ] `#/workflow` shows 11 boxes, 2 areas and exactly the arrows in the table above. The `graph.test.ts` snapshot
      matches it line for line.
- [ ] Adding a fake action to `actions.ts` in a test makes `buildWorkflowGraph` throw "no layout for …". Removing an
      action's layout makes it throw too.
- [ ] Each box's count equals the number of tickets in that status (and route) in the current space. Creating a ticket
      on the Board raises Submitted by 1 on this page within a second, without reloading. Switching space changes all
      counts.
- [ ] With **Requester**, only "Answered" is highlighted among human arrows. With **Approver**, every A arrow is. With
      **Admin**, all are. Agent and system arrows never dim.
- [ ] **Agent route** steps through Submitted → Backlog → Ready (agent) → In progress (agent) → In review → Done with
      one caption per step. **Person route** goes through the person boxes. Next, Back and Esc work from the keyboard.
      With reduced motion on, nothing moves by itself.
- [ ] Clicking **Needs human** opens All tickets filtered to Needs human. Clicking the "Merge" arrow explains it and
      says it needs an open PR.
- [ ] List view shows the same moves as the diagram. Tab reaches every box and arrow, and Enter opens its details.
- [ ] EN ↔ BG: every label is translated, role badges in BG are distinct letters, and nothing overlaps at
      1280 × 800. Dark ↔ light: the areas and arrows stay visible.
- [ ] `/impeccable audit the workflow page` reports no P0/P1, and `npx impeccable detect …/#/workflow` exits 0.
- [ ] `npm run typecheck && npm run lint && npm test && npm run test:e2e` pass.
