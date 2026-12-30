# Gate report — design
Gate: design_approved  Stage: design  Result: PASS

Review of attempt 3, updated for the final artifacts (DS version 0.3.1). It replaces the attempt-2 report (2 major, 6 minor findings), all of which are fixed.

The first pass over attempt 3 (DS 0.3.0) found 5 minor issues. The worker then changed the artifacts to address them. This report covers that change ("the delta"): all 5 are fixed. The delta introduced 2 new minor findings. There are no blocker or major findings.

Scope: `docs/design/ux-spec.md` (ux), `docs/design/design-system.md` (DS), `docs/design/accessibility.md` (a11y), `design/tokens.json` and `design/tools/*`. Judged against `workflow/gates.md`, both design standards, the four templates and the approved PRD.

## Evidence run by the reviewer

**After the delta, on the final artifacts**

| Check | Result |
|---|---|
| `orchestrator.py check design` | 4/4 `ok` |
| `check_tokens.py`, `contrast.py` | 278 tokens, 133 aliases, 0 errors; 71 pairs, 142 measurements, 0 failures |
| Contrast recomputed with separate reviewer code against the DS §2 table | 71 of 71 rows match within 0.03 and meet their minimum, in both themes |
| Style Dictionary build, output outside the repo | Succeeds. Compared with the pre-delta build, the only change is the added line `--breakpoint-wide: 1440px` in the `@theme` block |
| Unrelated edits | None found. Undoing the edits listed in the worker's edit script gives files with the same line, word and byte counts as the four files had in the first pass |
| Reviewer mock-up of the changed S3 header meta row, S3 release row and S4 items, at 320, 375, 768, 1024 and 1440, with normal and WCAG 1.4.12 text spacing | 0 px page overflow in all 10 cases. S4 items grow beyond the stated size: Finding 1 |

The mock-up is the reviewer's reading of the spec, with long names and placeholder icons. Its exact heights are indicative.

**Before the delta, still valid**

The delta did not change the S2 column widths, row rules, sticky rules or focus stops, and the theme is otherwise identical. These checks were not repeated.

| Check | Result |
|---|---|
| Worker's `measure.mjs`, rerun in Chrome 159 | 38 cases, 76 walks, 0 covered stops, 0 px page overflow. Column needs, row heights and toolbar heights equal the ux S2 tables |
| Worker's `control.mjs`, rerun | The attempt-2 rules hide 25 to 48 stops fully and clip 19 to 25 more, so the page can show the defect |
| Reviewer's own focus probe on the same mock-up | 0 covered content stops. S2 at 8 widths from 320 to 1920; Settings › Apps at 4 widths; S3 at 3 widths (Shift+Tab only); 401 px high viewports; toast at 1024×420; text spacing at 320. Forward Tab on S2 stopped early at 1440 and 1920; the worker's script covers it at 1440 |
| 44-character release tag on S2 | Wraps inside its cell or card at 320, 768, 1024 and 1440 |
| Worker's mock-up source compared with the written spec | Matches, apart from the differences ux S2 discloses |
| 30 icon names against `lucide-static` | All exist. The delta adds no icon |
| Template headings and placeholder search | All sections kept; nothing unfilled. The delta removes no heading |

**Not run:** compiling the `wide:` variant with Tailwind; focus walks on the changed S3 and S4 content (it adds no focus stop and changes no sticky bar); full mock-ups of S0, S1, S4, S6, S7 and S8; dark-theme rendering; Firefox and Safari; screen readers; touch; axe and Lighthouse; virtualised rows; the Cards view at ≥ 768. The Terrazzo parse was not repeated, so the 278 shown for it in DS is the worker's figure. Mermaid diagrams were read, not rendered. Reference products and asset licences were not checked online.

## First-pass findings on attempt 3

| # | Status | Evidence |
|---|---|---|
| 1 J2 flow described a tooltip | Resolved | ux §3 J2 node H: "Activate attention score: Popover breakdown". No leftover found |
| 2 Absolute dates only in a tooltip | Resolved for the cases raised | ux §7 and DS §7 Tooltip state the same exception. S3 and S4 show the date as text. See Finding 2 for two gaps |
| 3 Archived score shown as "—" | Resolved | DS §7 AttentionScore row and composition spec: muted "0" |
| 4 No 1440 px token | Resolved | `breakpoint.wide` in `tokens.json` and the built theme; cited in ux S2, DS §4 and §7, a11y §3 |
| 5 `input` contrast overstated | Resolved | DS §2: at least 3.1:1, lowest 3.11:1, which matches the table |

**New content beyond those findings:** the last-commit entry in the S3 header and the "since" date in S4 items. Neither conflicts with an FR: the first repeats FR-5 data, and the second supports the waiting time in FR-20. Both sit in content that scrolls, so the sticky-height rules in a11y §2 still hold.

## Attempt-2 findings

| # | Status | Evidence |
|---|---|---|
| 1 Focus under sticky headers (major) | Resolved | a11y §2 rules and per-screen table; ux S2 items 3 and 4; header-row and tab-list height tokens; both probes above |
| 2 S2 column widths (major) | Resolved | ux S2 width tables reproduced. "Sync failed" needs 81.7 px and has 84. Flagged-row description is 144 px at 768. Long tags wrap |
| 3 Tab focus | Resolved | ux S3 Interactions, a11y §3 and DS §7 agree: focus stays on the tab |
| 4 Tooltip-only content | Resolved | Score breakdown and status rule are popovers; `.devboard.yml` is visible text. The J2 leftover is also fixed |
| 5 `cv11` and `ss01` | Resolved | DS §3 uses `tnum` only |
| 6 Purge date | Resolved | A-UX10, S5 Apps and the dialog agree that only the ID is kept |
| 7 Settings › Apps at 320 px | Resolved | Stacked rows in ux S5 and DS §8; 0 overflow |
| 8 Small inconsistencies | Resolved | Back on S1 Scope; no `indigo` 800; separate icons per meaning; `z.dropdown` is 350 |

## Checklist

| Item | Result | Evidence |
|---|---|---|
| G1 Direction, references, attributes, anti-goals | PASS | DS §1 |
| G2 Default stack, customised theme, licence table | PASS | DS header, licence table, §2 |
| G3 Flow per journey; states per screen | PASS (minor) | ux §3 J1–J5, §4, §5; Finding 1 for the S4 skeleton |
| G4 Tokens valid DTCG, tiers, light and dark | PASS | Token check and build |
| G5 Contrast measured, all AA | PASS | Independent recomputation |
| G6 Type, spacing, grid, motion, reduced motion | PASS | DS §3–§5 |
| G7 Component inventory with states, variants, APG | PASS (minor) | DS §7: 31 shadcn components, 17 compositions; Findings 1 and 2 |
| G8 Responsive at 320/768/1024/1440 | PASS | Every screen in ux §5; S2, S3 tabs, Settings › Apps and the changed S3 and S4 rows measured |
| G9 `standards/design-system.md` §11 | PASS | All eight items, from the rows above |
| Standard: design-system §0–§3 | PASS | 32 variables per theme, three tiers, 2 families |
| Standard: design-system §4 layout | PASS | DS §4; 0 px overflow in every measured case |
| Standard: design-system §5 components | PASS | All eight fields present |
| Standard: design-system §6–§10 | PASS | DS §5, §6, §9; ux §7 |
| Standard: accessibility §1 perceivable | PASS | a11y §1; reflow and text spacing measured on S2 |
| Standard: accessibility §2 operable | PASS | a11y §2, §3 |
| Standard: accessibility §3 understandable | PASS | a11y §6 |
| Standard: accessibility §4 robust | PASS | a11y §3, §4 |
| Standard: accessibility §5 deliverables | PASS | All five present |
| Standard: accessibility §6 verification | PASS | Planned in a11y §7 and stated as not run |
| Templates: sections kept | PASS | Heading comparison |
| Traceability: journeys and FRs to screens | PASS | ux §4 covers all 30 FRs, compared with the PRD |
| Quality: not vague, not template-looking | PASS | Specific copy, asymmetric layouts, one dominant numeral |

## Ruling on A-UX13 (FR-8 tooltip)

**Accepted: the popover meets FR-8 in substance.** FR-8 requires the breakdown to be shown and to match the computed points. The popover lists every line, the points add up to the score, and it works by click, tap and keyboard. A tooltip could not hold the links or open reliably on touch, which NFR-4 and NFR-12 make necessary.

It is still a departure from the PRD's literal word "tooltip", and hovering alone shows nothing. A-UX13 now records this, and says the product owner can confirm or reverse it. The specification must write the FR-8 scenarios for a popover opened by click, tap or Enter, and cite A-UX13. The PRD should not be edited silently: the product owner can confirm the wording or reverse the decision through a change proposal.

**A-UX14 and the other changes:** a toolbar that scrolls away conflicts with no requirement, and `/` and `⌘K` still reach search. Sorting only through the `Select` below 1440 meets FR-8, because it covers every sort. The 48 and 56 px row minimums conflict with nothing in the PRD. Keeping the focused row and 5 neighbours mounted is a sound rule for NFR-2, but it is untested until implementation.

## Findings

1. **Minor: the stated inbox item size no longer fits its content.** Location: DS §7 InboxItem ("56 px row / 2-line card (< 768)"); ux S4 Layout ("`InboxItem`, 56 px") and Responsive ("a 2-line card"). With the added "since" date, a first-time contributor's item measured 96 to 116 px at 1024 and 148 to 186 px at 320. ux S4 already says the row grows, so nothing is lost or clipped. But the 8 loading skeletons follow the old size, and ux §6 relies on skeletons reserving the final height to keep CLS below 0.1 on the inbox (NFR-1). Fix: say "56 px minimum, grows" and describe the card below 768 px by its real lines. Give the skeleton a typical height for each layout.

2. **Minor: two date rules are incomplete.** Location: DS §7 FreshnessIndicator content rule; ux §7 "The tooltip is never the only visible place".
   - ux S3 shows "Synced 3 min ago · 23 Dec 2026, 13:02 GMT+7", but the FreshnessIndicator spec has no form or prop for an absolute date.
   - The "last delivery 2 min ago" text for webhooks in S5 has no visible absolute date anywhere, so the sentence in §7 is not true for it.
   - Fix: add the long form to FreshnessIndicator, or state that S3 renders the date beside it. Show the absolute date in S5, or limit the sentence to the listed places.

## Risks accepted
- Findings 1 and 2 do not block. Correct them before the specification copies the item size and the component API.
- Spare width is small: 1.2 px in "Open issues", 2.3 px in "Last commit" and 2.4 px in "PRs / issues" (compact), 0 px in the icon columns. Text cells wrap rather than overflow, and DS §8 requires re-measuring after any label, font or size change.
- The focus results come from a mock-up of S2, Settings › Apps and S3 only. The other screens rely on the written rule until the CI focus test in a11y §7 runs on the built UI.
- shadcn's `overflow-x-auto` table wrapper must be removed on S2, or the header will not stick. This is stated in ux S2 and DS §7.
- 14 px UI text is accepted because prose and mobile inputs are 16 px, and DS §3 records the reason.
- Usability validation has not been run. This is disclosed in ux §8 and planned.

## Reviewer
`gate-reviewer`, 2026-12-23
