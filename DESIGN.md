---
name: PVS Project Management
description: A dark-first, dense control room for tickets that AI agents work on.
colors:
  bg-page: "#060d19"
  bg-header: "#080f1d"
  bg-column: "#0b1320"
  bg-control: "#0d1625"
  bg-control-hover: "#16233a"
  bg-raised: "#0f1a2b"
  bg-banner: "#101f38"
  bg-pill: "#121a29"
  bg-nav-active: "#182d50"
  fg-nav-active: "#cae0ff"
  accent: "#74a6ef"
  accent-hover: "#8db7f3"
  on-accent: "#040f23"
  fg: "#edf0f6"
  fg-secondary: "#9aa5b8"
  fg-muted: "#7d8899"
  border: "#1b2537"
  border-control: "#5f6f89"
  scrim: "#02060dcc"
  danger: "#ff6b81"
  success: "#57d38c"
  badge-attention: "#ffb900"
  on-badge-attention: "#1a1200"
  avatar: "#326ec0"
  on-avatar: "#f5f8ff"
  group-agent-bg: "#131518"
  group-agent-border: "#9a7420"
  group-person-bg: "#06171f"
  group-person-border: "#2a8a5f"
  status-submitted: "#00a6f4"
  status-needs-info: "#fe9a00"
  status-backlog: "#615fff"
  status-ready: "#8e51ff"
  status-in-progress: "#2b7fff"
  status-needs-human: "#ff2056"
  status-in-review: "#00bba7"
  status-done: "#57d38c"
  light-bg-page: "#f5f7fb"
  light-bg-header: "#fcfdfe"
  light-bg-column: "#ebeff6"
  light-bg-control: "#fcfdfe"
  light-bg-control-hover: "#e3e9f3"
  light-bg-raised: "#fcfdfe"
  light-bg-banner: "#e1ebfb"
  light-bg-pill: "#e6ebf3"
  light-bg-nav-active: "#d9e6fb"
  light-fg-nav-active: "#163a70"
  light-accent: "#2b61b6"
  light-accent-hover: "#22529c"
  light-on-accent: "#f7faff"
  light-fg: "#0d1626"
  light-fg-secondary: "#465165"
  light-fg-muted: "#596477"
  light-border: "#d6dde8"
  light-border-control: "#748093"
  light-scrim: "#0d162666"
  light-danger: "#c70036"
  light-success: "#007a37"
  light-badge-attention: "#ffb900"
  light-on-badge-attention: "#1a1200"
  light-avatar: "#326ec0"
  light-on-avatar: "#f5f8ff"
  light-group-agent-bg: "#fdf6e8"
  light-group-agent-border: "#b97f0e"
  light-group-person-bg: "#e9f6ef"
  light-group-person-border: "#2f8f62"
  light-status-submitted: "#0084d1"
  light-status-needs-info: "#bb4d00"
  light-status-backlog: "#4f39f6"
  light-status-ready: "#7f22fe"
  light-status-in-progress: "#155dfc"
  light-status-needs-human: "#ec003f"
  light-status-in-review: "#00786f"
  light-status-done: "#008236"
typography:
  title:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.3
  heading:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.35
  caption:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.4
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
  full: "9999px"
spacing:
  unit: "4px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-secondary:
    backgroundColor: "{colors.bg-control}"
    textColor: "{colors.fg}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-secondary-hover:
    backgroundColor: "{colors.bg-control-hover}"
  button-ghost:
    textColor: "{colors.fg-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 8px"
    height: "32px"
  nav-item-active:
    backgroundColor: "{colors.bg-nav-active}"
    textColor: "{colors.fg-nav-active}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  segmented:
    backgroundColor: "{colors.bg-control}"
    textColor: "{colors.fg-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "32px"
  segmented-active:
    backgroundColor: "{colors.bg-nav-active}"
    textColor: "{colors.fg-nav-active}"
  space-pill:
    backgroundColor: "{colors.bg-pill}"
    textColor: "{colors.fg}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "4px 12px"
  banner:
    backgroundColor: "{colors.bg-banner}"
    textColor: "{colors.fg}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "12px 16px"
  column:
    backgroundColor: "{colors.bg-column}"
    textColor: "{colors.fg}"
    padding: "8px"
    width: "288px"
  ticket-card:
    backgroundColor: "{colors.bg-control}"
    textColor: "{colors.fg}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "12px"
  backlog-row:
    backgroundColor: "{colors.bg-control}"
    textColor: "{colors.fg}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
  review-panel:
    backgroundColor: "{colors.bg-column}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
    padding: "12px"
  agent-panel:
    backgroundColor: "{colors.group-agent-bg}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
    padding: "12px"
  drawer:
    backgroundColor: "{colors.bg-raised}"
    textColor: "{colors.fg}"
    padding: "16px 24px"
    width: "640px"
  empty-slot:
    backgroundColor: "{colors.bg-column}"
    textColor: "{colors.fg-muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.md}"
    padding: "16px"
  badge-attention:
    backgroundColor: "{colors.badge-attention}"
    textColor: "{colors.on-badge-attention}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: "16px"
  avatar:
    backgroundColor: "{colors.avatar}"
    textColor: "{colors.on-avatar}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    size: "24px"
  status-dot:
    rounded: "{rounded.full}"
    size: "8px"
  dialog:
    backgroundColor: "{colors.bg-raised}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
    padding: "24px"
---

# Design System: PVS Project Management

## Overview

**Creative North Star: "The Quiet Control Room"**

PPM is the screen a developer leaves open all day to watch agents work. Like a control room at night, the room
itself is dark and still, and the only things that light up are the signals: a status dot, a count that needs
attention, the one primary action. Surfaces step up in small, cool, blue-black tones, never in shadows or gradients,
so a board with eight columns and dozens of cards still reads as one calm field.

Density is a feature. The user knows this tool and uses it many times a day, so the type is small and tight, labels
are short, counts line up in tabular figures, and nothing is decorated. Ambition shows as precision: consistent 4 px
rhythm, exact alignment, and states (hover, focus, disabled, loading, dimmed) that are always there and always the
same.

The tokens were sampled from the two mockup screenshots (board and workflow). The status hues are Tailwind v4's 500
shades exactly, which suggests the mockup was built with Tailwind v4; the light theme uses the same token names with
darker (600 and 700) status shades so dots keep 3 : 1 on light columns.

**Key Characteristics:**

- Dark-first, with a light theme of the same token names behind `[data-theme="light"]`.
- Tonal layering in cool blue-blacks; no drop shadows on in-page surfaces.
- One accent (soft sky blue), used for primary actions, focus and workflow edges.
- Status is a coloured dot plus a text label, never colour alone.
- Small, dense type (14 px body, 13 px labels) in Inter, with tabular figures for numbers.

## Colors

A near-monochrome blue-black room with one calm blue accent and eight small status lights.

### Primary

- **Signal Blue** (`accent` #74a6ef, light #2b61b6): the New ticket and Read the report buttons, focus rings, links
  and workflow edges. Text on it uses **Deep Ink** (`on-accent` #040f23, 7.69 : 1).
- **Signal Blue, raised** (`accent-hover` #8db7f3): hover on accent-filled controls.

### Neutral

- **Night Floor** (`bg-page` #060d19): the page.
- **Header Band** (`bg-header` #080f1d): the top bar.
- **Lane** (`bg-column` #0b1320): board columns and empty slots.
- **Control** (`bg-control` #0d1625) and **Control, lit** (`bg-control-hover` #16233a): filter buttons, segmented
  tabs, workflow nodes, and their hover.
- **Raised** (`bg-raised` #0f1a2b): dialogs, drawers, tooltips and toasts.
- **Report Banner** (`bg-banner` #101f38): the weekly report banner.
- **Space Pill** (`bg-pill` #121a29): the space switcher.
- **Active Nav** (`bg-nav-active` #182d50 with `fg-nav-active` #cae0ff): the current top-bar page and the selected
  segment.
- **Text**: `fg` #edf0f6 for headings and primary text, `fg-secondary` #9aa5b8 for descriptions (7.83 : 1 on the
  page), `fg-muted` #7d8899 for quiet text such as "No tickets" (5.19 : 1 on a column).
- **Lines**: `border` #1b2537 for decorative dividers; `border-control` #5f6f89 for anything that marks the edge of an
  interactive control (3.65 : 1 on a column).
- **Scrim** (`scrim` #02060dcc): behind dialogs and drawers.

### Signals

- **Attention** (`badge-attention` #ffb900 with `on-badge-attention` #1a1200): notification counts.
- **Avatar** (`avatar` #326ec0 with `on-avatar` #f5f8ff): user initials.
- **Danger** (`danger` #ff6b81, light #c70036) and **Success** (`success` #57d38c, light #007a37): error and success
  text and icons, and a PR's +/− line counts. Light success is #007a37 so it holds 4.5 : 1 on the column tint the
  review panel sits on.
- **Agent route** (`group-agent-bg` #131518, dashed `group-agent-border` #9a7420): the "Done by a Claude agent" area.
- **Person route** (`group-person-bg` #06171f, dashed `group-person-border` #2a8a5f): the "Done by a person" area.

### Status

| Status | Dark | Light |
|---|---|---|
| Submitted | `status-submitted` #00a6f4 | #0084d1 |
| Needs info | `status-needs-info` #fe9a00 | #bb4d00 |
| Backlog | `status-backlog` #615fff | #4f39f6 |
| Ready | `status-ready` #8e51ff | #7f22fe |
| In progress | `status-in-progress` #2b7fff | #155dfc |
| Needs human | `status-needs-human` #ff2056 | #ec003f |
| In review | `status-in-review` #00bba7 | #00786f |
| Done | `status-done` #57d38c | #008236 |

### Named Rules

**The Dot Not Text Rule.** Status colours are for dots, borders and edges only. Backlog indigo is 4.07 : 1 on a
column, below the 4.5 : 1 text minimum, and several hues are worse on the light theme. Status labels are always `fg`
or `fg-secondary`.

**The One Light Rule.** Each region (the top bar, a banner, a dialog's footer) fills at most one control with
`accent`: its main action, as with New ticket and Read the report in the mockup. Everything else is `bg-control` or
ghost.

**The Same Name Rule.** The light theme redefines the same tokens under `[data-theme="light"]`; components never
branch on the theme. (In this file the light values carry a `light-` prefix, because frontmatter has one namespace.)

## Typography

**Sans:** Inter Variable (bundled from `@fontsource-variable/inter`, Latin and Cyrillic), falling back to the system
UI font. It matches the mockup, and its Cyrillic is as even as its Latin, which matters because every string also
ships in Bulgarian. **Mono:** the platform monospace, only for paths, versions and code.

### Hierarchy

- **Title** (600, 20 px, 1.3): page headings.
- **Heading** (600, 15 px, 1.4): section, column and dialog headings.
- **Body** (400, 14 px, 1.5): descriptions, banner text, form fields.
- **Label** (500, 13 px, 1.35): buttons, nav items, filters, pills, status labels.
- **Caption** (400, 12 px, 1.4): counts, timestamps, metadata. Nothing in the UI is smaller than 12 px.
- **Mono** (400, 12 px, 1.5): file paths, versions.

### Named Rules

**The Tabular Rule.** Every count, cost, duration and ticket number uses `tabular-nums` so columns of numbers line
up and counters do not jitter while they change.

## Layout

- 4 px spacing unit (`--spacing: 4px`); the common steps are 4, 8, 12, 16, 24 and 32 px.
- Designed for a desktop window: 1280 × 800 is the reference size, 900 × 600 the minimum window.
- Top bar 56 px high. Controls are 32 px high (28 px in dense toolbars), icon buttons 32 × 32 px.
- Board columns are 288 px lanes with 8 px gutters and 8 px inner padding; cards stack with 8 px gaps. Eight lanes
  are wider than the window, so the board scrolls sideways (and auto-scrolls while dragging near an edge).
- The ticket drawer is 640 px wide (`min(40rem, 100vw)`), docked right over any page; the Backlog sub-tab and the
  ticket tables run the full width with 16 px side padding.
- Text in fixed-width parts (column headers, filter buttons, pills, nav) truncates with an ellipsis or wraps without
  changing the height of its row: Bulgarian strings run about 30 % longer than English.

## Elevation & Depth

Flat, with tonal layering: each step up (page → header → column → control → raised) is a slightly lighter blue-black.
In-page surfaces have no shadow. Overlays (dialog, drawer, toast, tooltip) sit on `bg-raised` with a `border` edge
and one ambient shadow (`0 12px 32px rgb(2 6 13 / 0.45)`) so they separate from the board behind the scrim.

## Shapes

Gently rounded and consistent: 4 px (`sm`) for small inline things such as tags and kbd hints, 6 px (`md`) for
controls, 8 px (`lg`) for cards, backlog rows, in-drawer panels and banners, 12 px (`xl`) for dialogs, and fully round for the
space pill, avatars, badges and status dots. Two surfaces are square on purpose: board columns are lanes, not
rounded containers, so a card is never a card inside a card; and the drawer is an edge panel docked to the window,
with a single `border` on its open side. Borders are 1 px. Dashed 1 px borders are reserved for the two route
groups (agent amber, person green) and for the drop target while dragging.

## Components

**Buttons.** Quiet by default, one loud. 32 px high, 6 px radius, label type, 12 px side padding.
- *Primary*: `accent` fill, `on-accent` text; hover `accent-hover`.
- *Secondary*: `bg-control` fill, `fg` text, `border-control` edge; hover `bg-control-hover`.
- *Ghost*: no fill, `fg-secondary` text; hover `bg-control-hover` and `fg`.
- *Danger*: secondary shape with `danger` text.
- All: focus-visible shows a 2 px `accent` ring offset 2 px from the page; disabled drops to 50 % opacity with a
  not-allowed cursor and no hover; loading keeps the width, shows a spinner and sets `aria-busy`.

**Icon buttons.** 32 × 32 px ghost buttons with an `aria-label` and a tooltip carrying the same text.

**Navigation.** Top-bar items are label type in `fg-secondary`; the current page is `bg-nav-active` with
`fg-nav-active` and `aria-current="page"`.

**Segmented control.** A `bg-control` track with a `border-control` edge; the selected segment is `bg-nav-active` with
`fg-nav-active`. Arrow keys move the selection.

**Filter select.** A secondary button showing the filter name and current value, opening a listbox; the value
truncates. Its accessible name is "Name: value", since a combobox does not take one from its content.

**Status.** An 8 px round dot in the status colour, followed by the status label in `fg-secondary`. Never the dot
alone.

**Badges.** Count badges are fully round, 16 px high, caption type with tabular figures, on `badge-attention`.
Neutral tags are `bg-pill` with `fg-secondary`.

**Banner.** `bg-banner`, 8 px radius, body text in `fg`, one secondary or primary action at the end; text wraps to as
many lines as it needs (the Bulgarian report runs to two).

**Avatar.** 24 px circle, `avatar` fill, initials in caption type and `on-avatar`.

**Empty slot.** Centred `fg-muted` caption text ("No tickets") on the column's own `bg-column` surface, with no
edge of its own, so the column never holds a card inside a card. While a ticket is dragged over a column that can take
it, the slot shows a dashed 1 px `border-control` outline as the drop target.

**Dialog and Drawer.** `bg-raised`, close button top right, focus trapped and returned to the opener, Escape closes,
`scrim` behind. The dialog has a 12 px radius and a heading-type title; focus starts on the field marked
`data-autofocus` (the question box, New ticket's title), else the first control. The drawer is square, docked right,
with a title-type title (ticket key in `fg-secondary`, then the title) and a header strip of status, route,
requester and owner.

**Ticket card.** `bg-control` with a `border` edge, 8 px radius, 12 px padding: key and type icon in caption type,
the title in body type (two lines, `text-wrap: pretty`), then the route badge and the system pill. The whole card is
one button: Enter opens the drawer, M opens *Move to*, Space picks it up to drag. While a move waits on worca
or GitHub the card shows a spinner and "Starting…" or "Merging…" and stays in its column. The end of the last row is
the agent's: "Queued #2", a spinner with the step, or "Needs you" / "Couldn't start" in semibold `danger`, with the
cost so far in `fg-muted`.

**Move to menu.** Lists every column; those the ticket cannot reach are disabled with the reason under the name.
Text-requiring moves (a question, an answer, feedback) open a dialog that will not send blank text.

**Drawer panels.** In review, the *Pull request* panel (`bg-column`, 8 px radius) shows the PR, its checks and
blockers, the merge method and Merge, which stays focusable but off, with the reason, while GitHub will not merge.
A PR closed without a merge swaps Merge for Reopen and Mark done.
On the agent route, the *Agent* panel uses the agent group's dashed amber edge and tint. It leads with one state line
(semibold `danger` when it needs you), then the reason, then worca's own words in mono on `bg-column`. Questions are
native radio groups with the recommended option picked and tagged; "Other" opens a text box. One primary button:
Send answer, Resume, or Start over. Panel headings are heading
type. The history is a timeline: a 1 px `border` rail with a dot per event, newest first.

**Backlog row.** The Backlog sub-tab lists the column as full-width rows (`bg-control`, `border`, 8 px radius): drag
handle, checkbox, rank, key, type, title, system, route. Selected rows take an `accent` edge; one primary
"Mark ready (n)" acts on the selection.

**Ticket table.** My tickets and All tickets: a full-width table with caption-type headers in `fg-muted`, a
`border` rule under each row and `bg-control-hover` on hover. Headers are sort buttons with `aria-sort` and an arrow
on the active column; the sort lives in the URL like the filters.

**Toggle.** A filter that is on or off (Mine, Rejected) is a secondary button with one fixed label and
`aria-pressed`; pressed, it takes `bg-nav-active`, `fg-nav-active` and an `accent` edge.

**worca banner.** A `bg-banner` line under the top bar, caption type, only while worca keeps agents from working: offline
with runs waiting, or a version PPM was not tested with. One small action and a link to the settings.

**Settings.** Sub-tabs (General, GitHub, Systems, worca) as links like the board's, each its own page. Sections are
`bg-column` cards with an 8 px radius. A *system row* is `bg-control` with a `border` edge: name in heading type, the
repo as a quiet external link, neutral tags (Private, Fork of …), the local path in mono, then its health as a
success or danger dot with "Ready for the agent" / "Not ready for the agent" and every reason listed under it. A clone
shows a 6 px `bg-control` track filled with `accent` (`role="progressbar"`) and git's own phase and percentage.
Row actions are secondary or ghost; Remove is the danger variant. The repo picker lists repos as rows with a
`border` rule; archived repos hide behind a toggle and their Add stays off.

**Workflow canvas.** The diagram pans and zooms and nothing in it can be dragged. It fits the window between zoom 0.5 and
1.25, so its type is one step larger than elsewhere to stay readable when it shrinks. A *step* is `bg-control` with a
`border-control` edge and 8 px radius: an icon in the status colour, the status in heading type, one line of what it
means, and the count in a round `bg-raised` badge on the top right corner. The *areas* use the route groups' tint and
dashed edge. An *arrow* says who makes the move by its line (solid `accent` for people, dashed agent amber for the
agent, dotted `border-control` for GitHub) and again by the badges in its label: role letters on `bg-nav-active`, the
robot, or the GitHub mark. What is not being shown drops to 25 % opacity and comes back on hover, focus or when open.

**Popover.** `bg-raised` with a `border` edge, 8 px radius and the overlay shadow, a heading-type title, 320 px wide.
Not modal: Escape or a click elsewhere closes it and the focus goes back to what opened it.

**Tooltip.** `bg-raised` with a `border` edge, caption type, appears after a short delay and on keyboard focus.

**Toast.** `bg-raised` with a `border` edge and a status icon (success or danger), bottom right, announced through a
polite live region.

**Dimmed.** A column or card that cannot accept the dragged ticket drops to 40 % opacity; the label stays readable
for the reason it is dimmed.

## Do's and Don'ts

### Do:

- **Do** use the tokens (`bg-bg-column`, `text-fg-secondary`, `rounded-md` …) for every colour and radius. The
  stylesheet removes Tailwind's default palette, so a raw `zinc-500` does not compile to anything.
- **Do** pair every status colour with its label: dot + text.
- **Do** give every interactive element a visible `focus-visible` ring and a keyboard path.
- **Do** use `tabular-nums` for counts, costs and durations.
- **Do** check new UI on `#/design` in both themes and both languages at 1280 × 800.
- **Do** honour `prefers-reduced-motion`: drag animations and card transitions shorten to an instant change.
- **Do** build focus-managing widgets (menus, dialog, tooltip, select) on Radix primitives, styled only with tokens.

### Don't:

- **Don't** use a status colour for text; Backlog indigo fails 4.5 : 1 on a column.
- **Don't** add drop shadows, gradients or glows to in-page surfaces.
- **Don't** fill more than one control per region with `accent`.
- **Don't** set text below 12 px.
- **Don't** invert the dark palette to get the light one; light values are chosen for contrast on their own.
- **Don't** install **taste-skill** as a project skill in this repo. It is built for company websites (one section per
  screen, hero layouts, photos, shader effects) and steers an app UI such as the board toward landing-page patterns.
  It also installs a Claude Code Stop hook: once its `start.mjs deal` writes `.taste-skill/build.json`, the hook
  blocks the agent from finishing until headless-Chrome checks pass. Install it globally if you like and use it only
  for a future PPM marketing or download page. If it is ever armed here, close it with
  `node <skill>/scripts/gate.mjs --done "not a website"` and delete `.taste-skill/` (which `.gitignore` also ignores).
