# impeccable review: the Design page (`#/design`)

2026-12-19, branch `feat/design-foundation`, impeccable 4.13.16. Evidence for PLAN-design-foundation steps 7 and 8.

## What ran

| Check | Target | Result |
|---|---|---|
| `npx impeccable detect src/renderer` | 39 source files (regex rules) | exit 0, no findings |
| `npx impeccable detect http://localhost:5173/#/design` | rendered page, 1280 × 800 | first run exit 2 (3 × `nested-cards`); after the fix, exit 0 |
| `npx impeccable detect http://localhost:5173/#/board` and `#/settings` | rendered pages | exit 0 |
| `test/design-tokens.test.ts` | DESIGN.md frontmatter vs tokens.css, contrast pairs in both themes | 104 checks pass |
| Playwright (Edge), dark/light × EN/BG at 1280 × 800 | `#/design` | no horizontal overflow; the only clipped element is the count badge deliberately overlapping its bell |
| Playwright, BG at 900 × 600 (minimum window) | top bar | nav labels truncated; fixed (see F2), now none clipped |
| Playwright keyboard walk | `#/design`, `#/settings` | Segmented arrow keys and Space; Dialog traps focus, Escape closes, focus returns to the opener; FilterSelect opens and selects by keyboard; tooltips open on keyboard focus |

The detector's `hover-layout-shift` check ran on the first 20 of 84 controls (its 1500 ms budget), so hover layout
shift on the rest was not checked by the tool. All hover styles change only colour.

## Audit (technical)

| # | Dimension | Score | Key finding |
|---|---|---|---|
| 1 | Accessibility | 3 | Contrast proven by test in both themes; keyboard paths work. (F5, the unreachable New ticket reason, was fixed after this audit.) |
| 2 | Performance | 3 | One 507 kB JS bundle (158 kB gzip) including Radix; fonts load per script by `unicode-range`; the Design page is lazy and absent from production. No per-route splitting yet. |
| 3 | Theming | 4 | Tailwind's palette, sizes and radii are reset, so only tokens compile; both themes share token names; the theme is set before first paint. |
| 4 | Responsive | 3 | Desktop window 900–1280+ px checked in EN and BG. Nothing below the 900 px minimum window. |
| 5 | Implementation integrity | 4 | Detector clean on source and rendered pages after F1. |
| **Total** | | **17/20** | **Good** |

**No P0 or P1 findings.**

## Critique (design)

⚠️ DEGRADED: single-context (sub-agents were not spawned in this session). Re-run `/impeccable critique the design
page` after reloading Claude Code for the dual-agent version.

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 3 | Loading keeps width and sets `aria-busy`; toasts confirm moves. Real progress (agent runs) arrives with the board. |
| 2 | Match system / real world | 3 | Workflow vocabulary throughout, EN and BG. "Беклог" is a loanword; confirm with BG users. |
| 3 | User control and freedom | 3 | Escape and close on every overlay; segmented controls never empty. No undo yet (board). |
| 4 | Consistency and standards | 4 | One button base for every button, one focus ring, one token set. |
| 5 | Error prevention | 3 | Dimmed columns and drop targets say where a ticket can go before the drop. |
| 6 | Recognition rather than recall | 3 | Icon buttons carry labels and tooltips; filters show "Label: value". |
| 7 | Flexibility and efficiency | 2 | No keyboard shortcuts yet (New ticket, filter, search). Planned with the board. |
| 8 | Aesthetic and minimalist design | 3 | Calm tonal layering; status colour only in 8 px dots. |
| 9 | Error recovery | 3 | The error toast names the problem and the recovery. |
| 10 | Help and documentation | 2 | Tooltips only; no in-app help for the workflow yet (the Workflow page is deferred). |
| **Total** | | **29/40** | **Good** |

**Design specificity.** Authored for this product: the palette, status dots and route groups come from the mockup,
and the primitives are sized for a dense board (32 px controls, 13 px labels). The Design page itself is a dev
tool, laid out as a state matrix, and is not meant to persuade.

## All findings

| ID | P | Where | What | Status |
|---|---|---|---|---|
| F1 | P2 | `EmptySlot` in a column | Bordered box inside a filled column: detector `nested-cards` × 3. | **Fixed**: the slot sits on the column's surface; a dashed outline appears only as a drop target. |
| F2 | P2 | `TopBar` at 900 px, BG | Nav labels truncated to "Таб…". | **Fixed**: below 1024 px New ticket is icon-only (label kept for screen readers) and nav padding tightens; full labels also in `title`. |
| F3 | P2 | `app.css` reduced motion | The global kill froze the loading spinner, the only sign that work is running. | **Fixed**: `data-motion="essential"` opts the spinner out; it turns at half speed. |
| F4 | P3 | `Banner` | Title was always `h2`, so it nested wrongly inside a section. | **Fixed**: `titleLevel` prop. |
| F5 | P3 | `TopBar` New ticket | Disabled button: its tooltip ("comes with the board") is unreachable by keyboard. | **Fixed** (code review): `aria-disabled` keeps it focusable; the reason is also its `aria-describedby`. |
| F6 | P3 | `TopBar` language | Segments are named "EN" / "BG" (full names only in `title`). | Open. |
| F7 | P3 | bundle | No per-route code splitting. | Open: revisit when the board lands. |

## Next

1. Reload Claude Code (the skill and hook were installed in this session), then run `/impeccable critique the design
   page` and `/impeccable audit the design page` for the full dual-agent pass.
2. After plan 5, run `/impeccable document` to refresh DESIGN.md from the real components.
