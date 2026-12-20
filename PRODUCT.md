# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

The UI is an Electron renderer (React 19, Tailwind CSS v4). The same renderer also runs in a plain browser at
`http://localhost:5173` (`npm run dev:web`) against an in-memory mock API, which is how design tools and the detector
see it.

## Users

One developer who manages work across many of their own GitHub repos, on one machine. They hold every role at once
(requester, approver, owner): there is no sign-in and no team. They keep PPM open next to their editor through the
working day and come back to it between tasks to see what moved.

## Product Purpose

PPM (PVS Project Management) is where that developer describes tasks as tickets, hands them to an AI agent, and
follows progress until the work is merged. A ticket on the agent route goes to **worca**, which runs Clarify → Plan →
Implement → Review in its own worktree and opens a pull request. PPM follows the run to In review, where the developer
merges or sends it back with feedback. Success: the developer can see at a glance what each agent is doing, what is
waiting on them, and act on it in a few keystrokes.

## Positioning

A local, single-user board whose columns are driven by real agent runs rather than by hand: a ticket moves to Needs
human or In review because worca reached that point, and a merge on GitHub moves it to Done.

## Operating Context

- Desktop app window, typically 1280 px wide or more, beside an editor and a terminal.
- Works with the developer's GitHub repos ("systems"), grouped into a **space** (the top-left switcher) with its own
  ticket key prefix.
- worca is installed globally and Claude Code is signed in; PPM never bundles worca.
- Tickets follow one workflow: Submitted → (Needs info) → Backlog → Ready → In progress → (Needs human) → In review →
  Done. Two routes: done by a Claude agent, or done by a person.

## Capabilities and Constraints

- **Dense information.** A board with many columns and cards must stay scannable; counts and costs line up.
- **Dark-first**, with a light theme behind a toggle (system / dark / light, default system).
- **Keyboard-friendly.** Every action is reachable and visibly focused without a mouse.
- **English and Bulgarian** from day one. Bulgarian strings run longer ("Needs human" → "Нужен е човек"), so labels
  must ellipsize or wrap without layout jumps.
- Terminology: ticket, space, system (a repo), route (agent / person), status names as listed above.
- Undecided: weekly report, notifications, What's new, the Workflow diagram page and packaging are deferred.

## Brand Commitments

- Name: **PVS Project Management**, short **PPM**.
- The two mockup screenshots (board and workflow) are the binding visual reference; DESIGN.md records the tokens
  sampled from them.

## Evidence on Hand

- Mockup screenshots of the board and the workflow diagram (held by the owner, not in the repo).
- Workflow rules in `src/shared/workflow/`, the worca contract in `docs/worca-contract.md`.
- No testimonials, metrics or marketing copy exist. Do not invent any.

## Product Principles

1. **State you can trust.** What the board shows is what the agent and GitHub say, never a guess.
2. **Waiting on me comes first.** Needs info, Needs human and In review are the columns that ask for the user.
3. **Fast for the one person who uses it daily.** Density and keyboard paths beat onboarding and decoration.
4. **Local and private.** Everything runs on the user's machine.

## Accessibility & Inclusion

- WCAG 2.2 AA contrast for text (4.5 : 1) and UI parts (3 : 1) in both themes.
- Status is never colour alone: always a dot plus a text label.
- Visible focus on every interactive element; honour `prefers-reduced-motion`.
- Bulgarian text must fit as well as English.
