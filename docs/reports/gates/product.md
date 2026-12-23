# Gate report — product
Gate: product_approved  Stage: product  Result: PASS

Re-review (iteration 2). Artifacts reviewed: `docs/product/brief.md`, `docs/product/prd.md`, checked against `docs/idea.md`, `workflow/gates.md` (product_approved), `templates/product-brief.md`, `templates/prd.md` and `standards/definition-of-done.md`.

Commands run:
- `python3 scripts/orchestrator.py check product`: `docs/product/brief.md — ok`, `docs/product/prd.md — ok`.
- grep for template placeholders in docs/product: none found.
- `grep -n "^## "` on both artifacts: brief §1–§8 and PRD §1–§10 are all present.

## Checklist

| Item | Result | Evidence |
|---|---|---|
| Mechanical: artifacts `ok` in `check` | PASS | `check product` reports both ok; no template placeholders found. |
| Problem and personas grounded in evidence or explicit assumptions | PASS | Brief §2 quotes the idea's evidence and labels the persona pains as unvalidated assumptions. Brief §3: Maya is the primary persona; Kai is labelled *Assumption*. |
| Every journey (J-ID) has priority and maps to FR IDs | PASS | PRD §3 J1–J5 are all Must. The PRD §4 traceability table (lines 82–86) includes FR-30 under J1, J2, J4 and J5, which matches FR-30's Journey column. Every FR row's journey matches the table. |
| NFRs cover performance, accessibility (WCAG 2.2 AA), security/privacy, availability | PASS | PRD §5: NFR-1/2/3 cover performance, NFR-4 WCAG 2.2 AA, NFR-5/6/7 security, NFR-8 privacy, NFR-9 availability at 99.5% monthly, NFR-11 localization. |
| MVP boundary and non-goals explicit | PASS | Brief §7 In/Out; PRD §2 NG1–NG7; PRD §7 MVP (FR-1 to FR-20, FR-22 to FR-30) and Later (now including the Stats panel as item 7). |
| Risks have owners | PASS | Every row in PRD §9 has an Owner. |
| Success metrics measurable with targets | PASS | Brief §6 and PRD §6 give a definition, target and events for each metric. G3 now has a measurable 99% target. Events are required by FR-30. |
| Every FR has an observable, testable acceptance summary | PASS | FR-8 now defines the formula, tie-break and fixture acceptance (A/B/C give B, A, C). I checked the arithmetic: A=5, B=6, C=4+1=5, and A wins the tie on its longest-waiting item (10 d vs 2 d). FR-4 purge has a database-level test. FR-18 backfill has fixture acceptance. FR-30 has E2E, network-capture and query acceptance. |
| Faithfulness to `docs/idea.md` | PASS | All 5 journeys, constraints and success metrics are carried over. The north star now matches the idea ("weekly active use for 4 consecutive weeks"); the stretch goal is labelled as an autopilot Assumption (brief §6 line 51, PRD G5, §9). "Stars over time" is now delivered with a backfill (FR-18). |
| Template conformance: brief | PASS | §1–§8 and the header table are present. |
| Template conformance: PRD | PASS | §1–§10 are present, and every NFR category in the template is covered. |
| No vague text / untestable criteria / missing error paths | PASS | No TBD or "as needed". Error paths are covered: FR-1, FR-7, FR-14, FR-16, FR-18 (budget pause), FR-25, FR-26, FR-27, NFR-9. |
| Internal consistency | PASS | Brief §8 now cites NFR-5/NFR-6. NFR-8 purge refers to FR-4, which now defines purge. G3 matches PRD §6 and NFR-9. |
| Standard: `standards/definition-of-done.md` | PASS | Stage-level: no placeholders (`check` ok). DoR "open questions answered or recorded as assumptions": the 5 idea questions are recorded as "Decided (autopilot proposal; PO may revise, pending maintainer confirmation)" (PRD §9 lines 147–151), plus Assumption rows including the attention-score weights, star backfill and north-star stretch. DoD expectations are seeded in NFR-4, NFR-12 and NFR-14. Task-level items are N/A at the product stage. |

## Verification of previous findings

| # | Previous finding | Status | Evidence |
|---|---|---|---|
| 1 | Attention score undefined (major) | Fixed | PRD FR-8 (line 54) gives point weights, archived = 0, a three-level tie-break, a tooltip breakdown and fixture acceptance. Weights are recorded as an Assumption in §9 (line 160). |
| 2 | NFR-8 "hidden-and-purged" undefined | Fixed | FR-4 (line 50) defines purge with confirmation, exclusion list and a database test. NFR-8 (line 98) refers to the FR-4 purge and to access revocation. |
| 3 | Wrong star-history premise | Fixed | FR-18 (line 64) backfills with `starred_at`, capped at 5,000 per repo within the FR-27 budget, with a "partial" label. The §9 row (line 159) and brief §8 (line 89) are corrected. |
| 4 | Wrong NFR cross-reference in brief §8 | Fixed | Brief line 87 now cites NFR-5/NFR-6. |
| 5 | No FR for usage events / Stats panel | Fixed | FR-30 (line 76) lists the events, keeps them local and documents README queries. PRD §6 says database queries only, and the Stats panel is Later item 7. |
| 6 | G3 "never" inconsistent | Fixed | G3 (line 18) is now at least 99%, excluding outages. Brief §6 matches it. |
| 7 | Autopilot decisions presented as PO decisions; north star tightened silently | Fixed | §9 rows are labelled as autopilot proposals. The north star matches the idea and the stretch goal is an Assumption (line 161). |

## Findings

1. **minor** — `docs/product/prd.md` FR-30 acceptance compared with NFR-7. FR-30 requires that "a network capture during the run shows no outbound request other than to the allow-listed GitHub, npm and PyPI hosts". NFR-7's allow-list names only the GitHub API, the npm registry and PyPI, which is a server-side SSRF control. However, NFR-8 stores avatar URLs, so the browser will load images from `avatars.githubusercontent.com`. **Fix (can be done in the specification stage):** state that the FR-30 capture covers server-side outbound calls, or list the browser-side GitHub avatar host explicitly so the requirement and the CSP `img-src` stay consistent.

## Risks accepted

- Finding 1 (minor): the requirement is ambiguous between server-side and browser-side requests, and the specification and architecture stages can settle it when they define the CSP and R-### Gherkin. It does not affect product scope.
- The attention-score weights, status thresholds and the 48 h response target are autopilot proposals, labelled as Assumptions to tune after 4 weeks of dogfooding. The PO may revise them.

## Reviewer

`gate-reviewer` — 2026-12-23
