# PLAN: design foundation (tokens, impeccable, taste-skill)

## Goal

Turn your two screenshots into a design system the code enforces, set up impeccable so every UI change is checked,
and decide how taste-skill is used, so plan 5 builds the board on settled tokens and primitives instead of one-off
styles.

## Why now

Without this, the board gets built with ad-hoc colours and spacing and then restyled. impeccable works best on an
interface that exists *and* has a `PRODUCT.md`/`DESIGN.md`. Setting those up before plan 5 means its edit hook reviews
every component as it is written.

## Depends on

PLAN-app-foundation (Tailwind v4 and the `dev:web` browser build with the mock API).

## Tokens sampled from your screenshots (dark theme)

Measured from the pixels (most common colour in each region):

| Token | Value | Where seen |
|---|---|---|
| `bg-page` | `#060d19` | page |
| `bg-header` | `#080f1d` | top bar |
| `bg-column` | `#0b1320` | board columns, empty slots |
| `bg-control` | `#0d1625` | filter buttons, segmented tabs, workflow nodes |
| `bg-banner` | `#101f38` | weekly report banner |
| `bg-pill` | `#121a29` | space switcher |
| `bg-nav-active` / `fg-nav-active` | `#182d50` / `#cae0ff` | active "Board" nav item |
| `accent` / `on-accent` | `#74a6ef` / `#040f23` | New ticket, Read the report, workflow edges |
| `fg` | `#edf0f6` | headings, primary text |
| `fg-secondary` | `#9aa5b8` | descriptions |
| `fg-muted` | `#7d8899` | "No tickets" |
| `badge-attention` | `#ffb900` | notification count |
| `avatar` | `#326ec0` | user avatar |
| `group-agent-bg` | `#131518` (dashed amber border) | "Done by a Claude agent" area |
| `group-person-bg` | `#06171f` (dashed green border) | "Done by a person" area |

Status colours match Tailwind v4's 500 shades exactly, so the original design was most likely built with Tailwind v4:

| Status | Colour |
|---|---|
| Submitted | sky-500 `#00a6f4` |
| Needs info | amber-500 `#fe9a00` |
| Backlog | indigo-500 `#615fff` |
| Ready | violet-500 `#8e51ff` |
| In progress | blue-500 `#2b7fff` |
| Needs human | rose-500 `#ff2056` |
| In review | teal-500 `#00bba7` |
| Done | green (≈`#57d38c`, the check icon) |

Contrast, computed:

| Pair | Ratio |
|---|---|
| `fg-muted` on `bg-column` | 5.19 : 1 |
| `fg-secondary` on page | 7.83 : 1 |
| `on-accent` on `accent` | 7.69 : 1 |
| indigo-500 on a column | 4.07 : 1 |

Indigo is fine as a dot (non-text needs 3 : 1) but **fails 4.5 : 1 as text**. See the edge cases.

## Files to create or change

```
PRODUCT.md                         # written by /impeccable init (answer its questions with the content below)
DESIGN.md                          # DESIGN.md spec format: YAML token frontmatter + canonical sections
.impeccable/config.json            # created by init; commit it
.gitignore                         # + the impeccable runtime paths listed in its README
src/renderer/styles/tokens.css     # @theme { --color-bg-page: #060d19; … } dark + light ([data-theme])
src/renderer/styles/app.css        # imports tokens; base layer (focus ring, reduced motion, scrollbars)
src/renderer/components/ui/
  Button.tsx  IconButton.tsx  Badge.tsx  StatusDot.tsx  Segmented.tsx  FilterSelect.tsx
  Banner.tsx  Avatar.tsx  Dialog.tsx  Drawer.tsx  Tooltip.tsx  Toast.tsx  EmptySlot.tsx
src/renderer/pages/DesignPage.tsx  # #/design — every primitive in every state, both themes (dev only)
.github/workflows/ci.yml           # + impeccable detect steps
```

Use Radix primitives (or React Aria) for anything with keyboard or focus behaviour: menus, dialog, tooltip and the
select in filters. Style them only with the tokens.

## Implementation order

1. **Install impeccable** in the repo: `npx impeccable install` with scope = project, and say **yes to the design
   hook** (it scans every UI file Claude Code edits). Reload Claude Code.
2. **`/impeccable init`**. When it asks, give it:
   - Platform: web (Electron renderer).
   - Users: one developer managing work across many repos.
   - Purpose: describe tasks, hand them to an AI agent, follow progress.
   - Constraints: dense information, dark-first, keyboard-friendly, EN + BG text.

   Commit `PRODUCT.md` and `.impeccable/config.json`. App screens are always built code-first, so the comp-first
   question doesn't apply.
3. **Write `DESIGN.md` by hand from the tables above**, in impeccable's DESIGN.md format: YAML frontmatter with
   `colors`, `typography`, `rounded` and `spacing`, then `## Overview`, `## Colors`, `## Typography`, `## Layout`,
   `## Shapes`, `## Components` and `## Do's and Don'ts`. There is no code yet for `/impeccable document` to read; run
   it again after plan 5 to refresh the file from the real components.
4. **`tokens.css`**: put the tables into a Tailwind v4 `@theme` block. Then the light theme:
   - Design it now with the same token names under `[data-theme="light"]`, even roughly, because the moon toggle is in
     the design.
   - Run `/impeccable colorize` on the Design page for the light palette instead of inverting.
5. **Typography**:
   - Identify the font in your mockup's source (the screenshot's sans looks Inter-like).
   - impeccable's detector flags Inter by default (`overused-font`). Either pick another face now, or keep it and
     record the choice: `npx impeccable ignores add-value overused-font Inter --reason "Matches the PPM mockup"`.
   - Use `tabular-nums` for counts and costs.
6. **Primitives**: build the components listed above against `DesignPage`. Each shows default, hover, focus-visible,
   disabled and loading, plus "dimmed" for a column. Status is always **dot + label**, never colour alone.
7. **Review with impeccable**: with `npm run dev:web` running, run `/impeccable critique the design page`, then
   `/impeccable audit the design page`. Fix every P0 and P1.
8. **CI**: add `npx impeccable detect src/renderer` (source rules). Also add a job that starts `dev:web` and runs
   `npx impeccable detect http://localhost:5173/#/design` (rendered rules such as contrast and tiny text). Exit code 2
   = findings → fail. Exit code 1 = couldn't scan → fail.
9. **taste-skill**: see the edge case below. Record the decision in `DESIGN.md` under Do's and Don'ts.

## Edge cases found while exploring

- **taste-skill is built for company websites, not app UIs.**
  - Its SKILL.md says it builds "professional company websites at the level of figma.com and x.ai": one section per
    screen, dealt hero layouts, photos, and shader effects on software pages.
  - Pointed at a kanban board, it steers toward landing-page patterns.
  - It also installs a **Claude Code Stop hook**. Running its `start.mjs deal` writes `.taste-skill/build.json`. From
    then on the hook blocks the agent from finishing until headless-Chrome checks pass (up to three rounds).
  - **Recommendation:** don't install it as a project skill in `ppm`. Install it globally if you like, and use it for a
    future PPM marketing or download page. If it ever gets armed in this repo, close it with
    `node <skill>/scripts/gate.mjs --done "not a website"` and delete `.taste-skill/`.
- **impeccable live mode and the detector need the UI in a normal browser.** In Chrome the Electron preload
  (`window.ppm`) doesn't exist, so the renderer must fall back to the mock API (plan 2, step 8). Without that, every
  rendered check sees a blank page and passes or fails for the wrong reason.
- **impeccable live mode can write to your source** and runs a package.json script
  (`impeccable:manual-edit-validate`) if one exists. Keep that script undefined, or reviewed.
- **Status colours as text**: indigo-500 (Backlog) is 4.07 : 1 on a column, and several status colours will be worse
  on the light theme. Use the colour only for dots and borders. Labels use `fg` or `fg-secondary`.
- **The design is dark-first with a theme toggle.** Store the theme in settings: system / dark / light, default
  system. Set `data-theme` before first paint (inline script reading a value the preload passes), or every launch
  flashes white.
- **Bulgarian strings are longer.** For example "Needs human" → "Нужен е човек", and the banner text in your
  screenshot runs to two lines. Column headers, filter buttons and pills must ellipsize or wrap with no layout jump.
  Check the Design page in BG at 1280 px wide.
- **Reduced motion**: drag animations and card transitions honour `prefers-reduced-motion`.

## Acceptance criteria

- [ ] `PRODUCT.md`, `DESIGN.md` and `.impeccable/config.json` are committed. The frontmatter tokens in `DESIGN.md`
      equal the values in `tokens.css` (add a unit test that parses both and compares).
- [ ] `#/design` shows every primitive in every state. Switching dark/light and EN/BG shows no overflow at 1280 × 800.
- [ ] `npx impeccable detect src/renderer` exits 0. Any ignore has a `--reason`.
- [ ] `npx impeccable detect http://localhost:5173/#/design` exits 0 in CI.
- [ ] `/impeccable audit the design page` reports no P0 or P1 findings. Save the report or a screenshot.
- [ ] No `.taste-skill/` folder exists in the repo, and `DESIGN.md` records the taste-skill decision.
