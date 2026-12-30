# Requirements — DevBoard

Derived from `docs/product/prd.md`, `docs/design/ux-spec.md`, `docs/architecture/*`. Every requirement has testable acceptance criteria.

| Field | Value |
|---|---|
| Owner | Specification stage (Spec Kit method, autopilot) |
| Status | In review. Not approved until the `spec_approved` gate passes |
| Date | 2026-12-24, changed on 2026-12-29 after the user's decisions on four change proposals ("Decided by the user on 2026-12-29") |
| API contract | `specs/api/openapi.yaml` |
| Related | `specs/constitution.md`, `specs/plan.md`, `specs/tasks.md`, `specs/security/asvs-l2.md` |

**How to read this file.** The definitions in `docs/architecture/architecture.md` §6 ("Definitions the specification must reuse") apply everywhere: community item, waiting item, owner response, published release, sync error state, response time and star series. "RF-n" is a proposed change of an ADR or a settled detail, listed in `specs/plan.md` §8. The user accepted RF-1 to RF-4 on 2026-12-29, so they are part of the ADRs now. Texts in quotes are the exact English UI strings.

## Confirmation status

### Confirmed by the user
Source: the user replied "confirm" in chat on 2026-12-23 to a list that named these items. The coordinator passed the answer to this stage. The user saw the PRD texts in shortened form. This is a confirmation of wording and meaning. **It is not a gate approval.**

| Item | What was confirmed | Requirements |
|---|---|---|
| FR-16 wording | Private apps show no version and no registry link | R-022, R-023 |
| FR-18 wording | Star-history endpoint, "partial history", totals note | R-025, R-026 |
| FR-23 wording | 15 minutes in normal running; worker stops and pauses forced by GitHub do not count; the true age is always shown. The PRD wording changed again on 2026-12-24 (next table); the new wording is not confirmed | R-031, R-032, R-033 |
| NFR-2 wording | Only "Delete all data" is exempt from the write limit. The PRD sets no maximum time for it. The 30 seconds in the architecture are a design value | R-039, R-040, NR-004 |
| NFR-3 wording | Same exclusions as FR-23. Changed again on 2026-12-24, like FR-23 | R-032, NR-005 |
| NG8 wording | Personal account only | R-004 |
| G3 | "Rate-limit exhaustion" means GitHub's own limit only. A delay caused by DevBoard's own 50% budget counts as late | R-032, R-043 |
| Clarification D | `.env.example` lists every name and holds no secret value | NR-020 |
| Clarification E | The server contacts `github.com` only for the sign-in token exchange | NR-012 |
| Clarification F | The network test allows GitHub avatar images in the browser | R-043, NR-012 |

### Decided by the user on 2026-12-24
Source: a question dialog. The coordinator passed the answers to this stage; `openspec/changes/v1-scope-decisions/proposal.md` §2 records them. The user decided the substance. The exact wording awaits their review. **It is not a gate approval.** RF-1 to RF-4 and A-SP2 were decided later (next table).

| Item | What was decided | Requirements |
|---|---|---|
| Freshness with failing apps (FR-23, NFR-3, G3) | The 15 minutes must hold while up to 10% of the apps are failing or recovering (20 of 200). Beyond that, DevBoard does its best and shows the true age | R-031, R-032, R-043 |
| A-SP1, partial outages | A partial GitHub outage is left out of the 15 minutes like a full one. The true age is always shown, and the time is stored separately. The user was told that random failures that look like an outage may rarely be left out too | R-032, R-043 |
| "Sign out everywhere" (FR-28) | Version 1 has one button in Settings that ends every session, including the current one | R-046 |

### Decided by the user on 2026-12-29
Source: a question dialog with the answer "Accept all". The coordinator passed it to this stage, and each proposal records it in its decision table. **It is not a gate approval.** The last three rows come from two later answers of the same day, "yes to both" and a second dialog.

| Item | What was decided | Requirements |
|---|---|---|
| RF-1 to RF-4 (`outage-and-lifecycle-rules`) | Tests before a pause, daily totals, worker gaps of more than 10 seconds (this includes A-SP2), wall-clock deadline of a deletion | R-031 to R-033, R-039, R-040, R-042 |
| IF-1 to IF-8 (`implementation-findings-m0`) | Among others: the sync stops when the GitHub App has more than the four read permissions; no request can fill the memory of `web`; the number on an error page is in the log | R-003, R-012, R-042, R-044, NR-009, NR-011 |
| Rows A, B, E, F and DG-1 to DG-6 (`document-gaps-m0`) | Details as they are built, technical rules, and six choices: form of dates, no HTTP number in sync errors, progress only for runs the owner starts, separate limits for IPv4 and IPv6, wide tables scroll in their own box, new writes wait behind a waiting deletion | R-003, R-008, R-018, R-021, R-031, R-034, R-039, R-040, R-044, R-046, NR-008 to NR-010, NR-012, NR-013, NR-016, NR-018, NR-019, NR-023 |
| Gaps closed in any case, and the wording of the decided part (`outage-and-lifecycle-rules` §2) | Six rules on pauses, locks and statuses; the wording for `outage_partial`, the two freshness counters and "Sign out everywhere"; the totals of a day are complete when `totals_done` exists | R-032, R-033, R-039, R-042, R-043, R-045, R-046 |
| Page for other accounts (`decisions-2026-12-29`) | No link besides the button; the button makes GitHub show its account picker | R-002 |
| Tokens and the full pass (`decisions-2026-12-29`) | A token with wrong permissions: nothing is stored, the connection error of the last sync shows, no new status, no failure of the app. "Delete all data" during a pause: the token is dropped and not revoked. `last_full_sync_at` is the start of the pass | R-003, R-031, R-039 |
| Questions H to P and R to X (`open-questions-2026-12-29`) | 16 rules for rare cases of outages, tokens, budget and links, the logo, and one text of the architecture. Source: the question "Do you accept my recommendations for all 16?", answer "ok". H was asked again and corrected, together with the protections of the parse process and the first response of the owner: "Do you accept all three?", answer "yes". Last, the 14-day guard of the nightly clean-up: "Do you want to keep this 14-day protection in the nightly clean-up?", answer "yes, keep it" | R-006, R-021, R-024, R-027, R-030, R-032, R-036, R-042, NR-010, NR-013 |

### Not confirmed by the user
These are assumptions or open risks. Work continues on them, and the user can change any of them. **None of them is approved or accepted.**

| Item | Meaning | Requirements affected |
|---|---|---|
| A-UX9 | Hiding needs no confirmation and has a 10-second Undo | R-007 |
| A-UX10 | A purged repository shows only its ID: no name, no date | R-008 |
| A-UX11 | After "Delete all data" the owner lands on the sign-in page with a notice | R-039 |
| A-UX12 | Overview rows are at least 48 or 56 px high and grow | R-010 |
| A-UX13 | The score breakdown is a popover, where FR-8 says "tooltip" | R-014 |
| A-UX14 | The overview toolbar scrolls away | R-010, NR-001 |
| A-AR3 | A pre-release counts as a published release | R-011, R-013, R-021 |
| A-AR4 | Repositories granted later are imported automatically | R-006 |
| A-AR2 | Sessions last 7 days without use and 30 days at most | R-038, NR-008 |
| A-AR5 | An answered item leaves the inbox and does not return after new commits | R-027 |
| A-AR7 | Retention periods | R-042, NR-013 |
| RR-1 | Purged data stays in backups for up to 14 days | NR-013, NR-022 |
| RR-2 | Host security and disk encryption depend on the operator | NR-007, NR-022 |
| RR-3 | A new supply-chain attack may pass the checks | NR-021 |
| RR-4 | `style-src` allows inline styles | NR-011 |
| RR-5 | GitHub sees the owner's IP address when avatars load | NR-012 |
| RR-6 | A stolen, unlocked browser session can delete all data | R-039 |
| RR-7 | Someone who breaks into `web` can read the synced data | NR-024 |
| **A-SP3** (new) | Skeleton heights of the inbox: 160 px below 768 px, 96 px from 768 px. To be corrected from the built page | R-028 |
| **A-SP4** (new) | S3 and S5 print the absolute date beside the relative text. `FreshnessIndicator` itself does not change | R-036, R-045 |
| **A-SP5** (new) | The "All / Only selected repositories" choice in onboarding shows what GitHub granted and links to GitHub. It cannot change the grant | R-004 |
| **A-SP6** (new) | Texts and waiting times when the result of a purge or a deletion is unknown | R-009, R-040 |
| **A-SP7** (new) | "10 most recent issues and PRs" (FR-17) are the 10 with the latest activity, open or closed, with their state shown | R-024 |
| **A-SP8** (new) | The status that `.devboard.yml` sets is used by every rule that depends on the status, including "archived apps score 0" | R-012, R-013 |
| **A-SP9** (new) | "10%" is rounded down and is at least 1 app | R-032, R-043 |
| **A-SP10** (new) | An app counts as failing or recovering from its first failed sync until its next successful one. Its own data is outside the 15 minutes for that time | R-032, R-043 |
| **A-SP11** (new) | The G3 value leaves out checks made while more than 10% of the apps are failing or recovering. **This can hide real lateness:** in a model with 200 apps and 5% of all requests timing out, the G3 value was 100%, while every app was fresh in only 13% of the checks. So DevBoard stores the strict and the raw value too | R-043 |
| **A-SP12** (new) | "Sign out everywhere" asks for no confirmation. If its answer is lost and a retry finds no session, the owner lands on the sign-in page without the notice "signed out everywhere", because DevBoard cannot confirm it then | R-046 |

## Traceability
| Req ID | PRD ref | Screen(s) | Priority | Test level (unit/integration/E2E) |
|---|---|---|---|---|
| R-001 | FR-1 / J1 | S0 | Must | E2E + integration |
| R-002 | FR-1 / J1 | S0b | Must | E2E + integration |
| R-003 | FR-2 / J1 | S1, S5 | Must | integration + E2E |
| R-004 | FR-2, FR-3 / J1 / NG8 | S1 | Must | E2E + component |
| R-005 | FR-3 / J1 | S1, app shell | Must | E2E + integration + load |
| R-006 | FR-3, FR-4, NFR-8 / J1, J5 | S2, S5 | Must | integration |
| R-007 | FR-4 / J1 | S2, S3, S5, S7, S8 | Should | E2E + integration |
| R-008 | FR-4, NFR-8 / J1 | S5 | Should | integration + E2E |
| R-009 | FR-4, NFR-8 / J1 | S5 | Should | component + integration |
| R-010 | FR-5, NFR-2, NFR-9 / J2 | S2 | Must | E2E + integration + visual |
| R-011 | FR-6 / J2 | S2, S3 | Must | unit |
| R-012 | FR-7 / J2, J3 | S2, S3 | Should | unit + integration + E2E |
| R-013 | FR-8 / J2 | S2 | Must | unit + E2E |
| R-014 | FR-8, NFR-4 / J2 | S2 | Must | component + E2E |
| R-015 | FR-9 / J2 | S2 | Should | unit + component |
| R-016 | FR-10 / J2 | S2 | Should | unit + E2E + performance |
| R-017 | FR-11 / J3 | S3 | Must | E2E + component |
| R-018 | FR-12 / J3 | S3 | Must | unit + integration + E2E |
| R-019 | FR-13 / J3 | S3 | Must | unit + E2E |
| R-020 | FR-14 / J3, J2 | S3 | Should | unit + component |
| R-021 | FR-15 / J3 | S3 | Must | integration + E2E |
| R-022 | FR-16 / J3, J2 | S3, S2 | Should | unit + integration |
| R-023 | FR-16, NFR-8 / J3 | S3, S2 | Should | integration |
| R-024 | FR-17, FR-19 / J3 | S3 | Must | integration + E2E |
| R-025 | FR-18, FR-27 / J3 | S3 | Should | integration + E2E |
| R-026 | FR-18, NFR-4 / J3 | S3 | Should | integration + E2E |
| R-027 | FR-19 / J4 | S4 | Must | unit + integration |
| R-028 | FR-20, NFR-1 / J4 | S4 | Must | E2E + component + visual |
| R-029 | FR-21 / J4 | S4 | Could | integration + E2E |
| R-030 | FR-22 / J4 | S4, S3 | Should | unit + E2E |
| R-031 | FR-23, NFR-3 / J5 | S5, S6 | Must | integration + simulation + soak |
| R-032 | FR-23, NFR-3, NFR-9 / J5 | S6 | Must | unit + simulation + integration |
| R-033 | FR-23, NFR-10 / J5 | n/a | Must | integration (two workers) |
| R-034 | FR-24 / J5 | S6, S2, S3, S7 | Must | E2E + integration |
| R-035 | FR-25 / J5 | S5 | Should | integration |
| R-036 | FR-26, NFR-9, NFR-11 / J5 | app shell, S2, S3, S4, S6 | Must | unit + component + E2E |
| R-037 | FR-27, NFR-3 / J5 | S5, S6 | Must | unit + integration + simulation |
| R-038 | FR-28, NFR-6 / J1 | owner menu, S5, S7 | Must | integration + E2E |
| R-039 | FR-28, NFR-2, NFR-8 / J1 | S5, S0 | Must | integration + E2E + full-size |
| R-040 | FR-28, NFR-2 / J1 | S5, S0 | Must | component + integration |
| R-041 | FR-29, NFR-4 / J2 | app shell, S5, S7 | Should | E2E + visual |
| R-042 | FR-30, NFR-8 / J1, J2, J4, J5 | n/a | Should | integration |
| R-043 | FR-30, NFR-7, NFR-8 / J1–J5 | n/a | Should | integration + E2E capture |
| R-044 | FR-8, FR-4, FR-10, NFR-4 / J1–J5 | app shell, S7, S8 | Must | E2E + component |
| R-045 | FR-23, FR-25, FR-27, FR-29 / J5, J2 | S5 | Must | E2E + component |
| R-046 | FR-28, NFR-6 / J1 | S5, S0 | Must | integration + component + E2E |
| NR-001 | NFR-4 | all | Must | CI: axe and focus test. QA: keyboard, screen reader, zoom (T-137) |
| NR-002 | NFR-1 | all | Must | Lighthouse CI; Playwright for INP and CLS |
| NR-003 | NFR-1 | all | Must | `size-limit` in CI |
| NR-004 | NFR-2 | all | Must | k6 with 200 apps; query-count tests |
| NR-005 | NFR-3 | all | Must | Load, pacing, stop and soak tests |
| NR-006 | NFR-5 | all | Must | `specs/security/asvs-l2.md`, T-135, QA |
| NR-007 | NFR-6, SR-7 | all | Must | Integration tests; table scan |
| NR-008 | NFR-6, SR-1 to SR-4 | all | Must | Route inventory; integration tests |
| NR-009 | NFR-6, SR-5 | all | Must | Integration tests |
| NR-010 | NFR-7, SR-9, SR-11, SR-13 | all | Must | Fixture tests; E2E |
| NR-011 | NFR-7, NFR-8, SR-10, SR-16, SR-19 | all | Must | Header tests; Compose test of the proxy; E2E fails on a CSP violation |
| NR-012 | NFR-7, SR-12 | all | Must | Unit tests; network capture |
| NR-013 | NFR-8, SR-15 | all | Must | Leak test |
| NR-014 | NFR-6, NFR-8, SR-8 | all | Must | Log test, including Caddy |
| NR-015 | NFR-9 | all | Must | Outage test; uptime is measured after deployment |
| NR-016 | NFR-10 | all | Must | Integration tests |
| NR-017 | NFR-10 | all | Must | CI job |
| NR-018 | NFR-11 | all | Must | Unit tests; lint rule |
| NR-019 | NFR-12 | all | Must | Playwright on three engines; T-137 for real Safari and Edge |
| NR-020 | NFR-13, SR-19 | all | Must | Clean-machine test in CI |
| NR-021 | NFR-14, SR-17 | all | Must | CI |
| NR-022 | NFR-8, NFR-10, SR-15, SR-16 | all | Must | Restore test; deployment checklist |
| NR-023 | NFR-13, SR-18 | all | Must | Log tests; rule check |
| NR-024 | NFR-5, NFR-8, SR-14, SR-16 | all | Must | Integration test; lint rule; Compose tests |
| NR-025 | NFR-4, NFR-12 | all | Must | Token lint; visual regression |

Every PRD requirement and its tasks:

| PRD | Requirements | Tasks |
|---|---|---|
| FR-1 | R-001, R-002 | T-020, T-029, T-030, T-122, T-136, T-171, T-173 |
| FR-2 | R-003, R-004 | T-042, T-047, T-053, T-058, T-059, T-060, T-061, T-062, T-099, T-101, T-122, T-133, T-134, T-136, T-154, T-157, T-167 |
| FR-3 | R-004, R-005, R-006 | T-054, T-058, T-060, T-061, T-062, T-063, T-065, T-067, T-068, T-099, T-117, T-122, T-133, T-136, T-167 |
| FR-4 | R-006, R-007, R-008, R-009, R-044 | T-034, T-052, T-058, T-060, T-064, T-066, T-067, T-068, T-074, T-077, T-078, T-089, T-105, T-106, T-107, T-108, T-117, T-122, T-124, T-173 |
| FR-5 | R-010 | T-048, T-071, T-073, T-074, T-075, T-123, T-149, T-172 |
| FR-6 | R-011 | T-036, T-069, T-172 |
| FR-7 | R-012 | T-053, T-080, T-123 |
| FR-8 | R-013, R-014, R-044 | T-034, T-070, T-071, T-072, T-076, T-106, T-107, T-108, T-123, T-124, T-173 |
| FR-9 | R-015 | T-036, T-070, T-074 |
| FR-10 | R-016, R-044 | T-034, T-076, T-106, T-107, T-108, T-123, T-124, T-173 |
| FR-11 | R-017 | T-078, T-079, T-142 |
| FR-12 | R-018 | T-048, T-051, T-053, T-081, T-142, T-163, T-167, T-172 |
| FR-13 | R-019 | T-051, T-082, T-142, T-167 |
| FR-14 | R-020 | T-051, T-083 |
| FR-15 | R-021 | T-048, T-051, T-052, T-084, T-142, T-162, T-167 |
| FR-16 | R-022, R-023 | T-085, T-086, T-087, T-125 |
| FR-17 | R-024 | T-048, T-088, T-090, T-142, T-167 |
| FR-18 | R-025, R-026 | T-088, T-089, T-091, T-136, T-142 |
| FR-19 | R-024, R-027 | T-048, T-049, T-088, T-090, T-092, T-094, T-124, T-142, T-167 |
| FR-20 | R-028 | T-093, T-094, T-095, T-098, T-124, T-128 |
| FR-21 | R-029 | T-097 |
| FR-22 | R-030 | T-049, T-096, T-124 |
| FR-23 | R-031, R-032, R-033, R-045 | T-021, T-035, T-038, T-039, T-040, T-043, T-044, T-045, T-046, T-047, T-053, T-055, T-056, T-057, T-058, T-071, T-099, T-100, T-103, T-104, T-124, T-130, T-131, T-136, T-150, T-153, T-156, T-157, T-158 |
| FR-24 | R-034 | T-053, T-054, T-078, T-099, T-100, T-101, T-124, T-167 |
| FR-25 | R-035, R-045 | T-035, T-047, T-102, T-103, T-104, T-124, T-136 |
| FR-26 | R-036 | T-017, T-036, T-046, T-053, T-071, T-078, T-099, T-101, T-124, T-131 |
| FR-27 | R-025, R-037, R-045 | T-035, T-045, T-047, T-089, T-091, T-103, T-104, T-124, T-130, T-136, T-150, T-153 |
| FR-28 | R-038, R-039, R-040, R-046 | T-028, T-029, T-030, T-031, T-103, T-109, T-110, T-111, T-112, T-113, T-117, T-118, T-122, T-154, T-155, T-159, T-169 |
| FR-29 | R-041, R-045 | T-004, T-035, T-047, T-103, T-104, T-124, T-126 |
| FR-30 | R-042, R-043 | T-029, T-045, T-047, T-053, T-054, T-058, T-060, T-073, T-095, T-113, T-114, T-115, T-116, T-122, T-123, T-124, T-125, T-133 |
| NFR-1 | R-028, NR-002, NR-003 | T-024, T-030, T-093, T-094, T-095, T-098, T-124, T-128, T-129, T-171, T-173 |
| NFR-2 | R-010, R-039, R-040, NR-004 | T-024, T-027, T-029, T-031, T-048, T-066, T-071, T-073, T-074, T-075, T-094, T-103, T-109, T-110, T-111, T-113, T-117, T-118, T-122, T-123, T-129, T-131, T-149, T-159, T-169, T-172 |
| NFR-3 | R-031, R-032, R-037, NR-005 | T-021, T-032, T-043, T-044, T-045, T-046, T-047, T-053, T-055, T-057, T-058, T-065, T-071, T-099, T-100, T-103, T-130, T-131, T-136, T-150, T-153, T-156, T-157, T-169 |
| NFR-4 | R-014, R-026, R-041, R-044, NR-001, NR-025 | T-002, T-004, T-005, T-006, T-007, T-008, T-009, T-023, T-034, T-035, T-036, T-072, T-073, T-088, T-091, T-104, T-106, T-107, T-108, T-123, T-124, T-126, T-128, T-137, T-142, T-143, T-144, T-145, T-146, T-164, T-170, T-173 |
| NFR-5 | NR-006, NR-024 | T-002, T-018, T-022, T-121, T-135, T-141, T-152 |
| NFR-6 | R-038, R-046, NR-007, NR-008, NR-009, NR-014 | T-010, T-011, T-012, T-014, T-015, T-022, T-028, T-029, T-030, T-041, T-042, T-059, T-102, T-108, T-110, T-112, T-120, T-122, T-134, T-154, T-155, T-159, T-160, T-161 |
| NFR-7 | R-043, NR-010, NR-011, NR-012 | T-011, T-029, T-032, T-036, T-050, T-051, T-080, T-085, T-115, T-116, T-125, T-133, T-142, T-147, T-152, T-160, T-162, T-163, T-164 |
| NFR-8 | R-006, R-008, R-009, R-023, R-039, R-042, R-043, NR-011, NR-013, NR-014, NR-022, NR-024 | T-002, T-011, T-012, T-018, T-022, T-025, T-026, T-029, T-031, T-037, T-045, T-047, T-052, T-053, T-054, T-058, T-060, T-066, T-067, T-068, T-073, T-086, T-087, T-089, T-095, T-103, T-105, T-108, T-109, T-111, T-113, T-114, T-115, T-116, T-117, T-118, T-120, T-121, T-122, T-123, T-124, T-125, T-133, T-141, T-147, T-148, T-152, T-159, T-160, T-169 |
| NFR-9 | R-010, R-032, R-036, NR-015 | T-017, T-019, T-021, T-036, T-044, T-045, T-046, T-047, T-048, T-053, T-055, T-058, T-071, T-073, T-074, T-075, T-078, T-099, T-100, T-101, T-123, T-124, T-131, T-149, T-150, T-153, T-156, T-157, T-172 |
| NFR-10 | R-033, NR-016, NR-017, NR-022 | T-018, T-025, T-026, T-031, T-037, T-038, T-039, T-040, T-043, T-049, T-052, T-053, T-056, T-057, T-103, T-121, T-133, T-140, T-150, T-156, T-157, T-158, T-159, T-162, T-165 |
| NFR-11 | R-036, NR-018 | T-002, T-016, T-017, T-036, T-046, T-050, T-053, T-071, T-078, T-099, T-101, T-124, T-127, T-131, T-167 |
| NFR-12 | NR-019, NR-025 | T-002, T-004, T-005, T-006, T-007, T-008, T-009, T-023, T-034, T-036, T-075, T-127, T-128, T-137, T-143, T-144, T-145, T-146, T-164, T-170, T-173 |
| NFR-13 | NR-020, NR-023 | T-010, T-012, T-014, T-015, T-019, T-022, T-028, T-029, T-033, T-038, T-066, T-102, T-109, T-112, T-119, T-120, T-132, T-133, T-155, T-165, T-166 |
| NFR-14 | NR-021 | T-001, T-002, T-003, T-013, T-020, T-021, T-027, T-122, T-123, T-124, T-138, T-139, T-140, T-142, T-151, T-168 |

## Functional requirements

### R-001 — Owner signs in with GitHub
**Trace:** FR-1 / J1 · S0 · Must · E2E + integration

**Description:** The system shall sign in with GitHub (OAuth with `state` and PKCE S256) and create a session only for the account whose numeric ID equals `OWNER_GITHUB_ID`.

**Acceptance criteria**
```gherkin
Scenario: The owner signs in
  Given the instance is configured with the owner's numeric GitHub ID
  When the owner completes GitHub sign-in
  Then a new session is created and a `session_started` event is stored
  And the owner lands on the overview, or on onboarding if nothing is imported yet

Scenario: The owner changed their login name
  Given the owner renamed their GitHub account and the numeric ID is the same
  When the owner signs in
  Then the sign-in succeeds and the stored login is updated

Scenario Outline: A broken sign-in is refused
  When the callback arrives with <problem>
  Then no session is created
  And S0 shows "GitHub sign-in didn't complete. Try again — if it keeps failing, check that the GitHub App is installed for this instance."

  Examples:
    | problem                          |
    | a wrong or missing `state`       |
    | a missing PKCE verifier cookie   |
    | an error answer from GitHub      |
    | a timeout of the token exchange  |

Scenario: Revoking the user token fails
  Given GitHub answers the token revocation with an error
  When the owner signs in
  Then the sign-in still succeeds, the failure is logged with a code, and no table holds the token
```

**UI states:** default · loading ("Redirecting to GitHub…") · empty n/a · error · notice after deletion (R-039)
**Notes:** The user token lives only in memory and is revoked right after `GET /user` (ADR-0003). At most 10 requests per minute on `/auth/*` (NR-009).

### R-002 — Other accounts are denied
**Trace:** FR-1 / J1 · S0b · Must · E2E + integration

**Description:** The system shall refuse every other GitHub account without creating a session, and shall not reveal who the owner is.

**Acceptance criteria**
```gherkin
Scenario: Another account signs in
  Given a GitHub account whose numeric ID is not the owner's
  When it completes GitHub sign-in
  Then no row is written to `sessions`
  And S0b shows "This DevBoard belongs to another account" and "You signed in as @login. Only the instance owner can use it."
  And focus is on the page heading

Scenario: Choosing another account
  When the button on S0b is used
  Then GitHub is asked to show its account picker
  And the ordinary sign-in on S0 does not ask for it

Scenario: No way to the owner
  Then the button is the only link on S0b, and no address of a repository is on the page

Scenario: Someone takes over the owner's old login name
  Given an account with the owner's former login and a different numeric ID
  When it completes GitHub sign-in
  Then access is denied

Scenario: The refusal page is opened later
  Given the 60-second cookie with the refused login has expired
  When `/access-denied` is opened
  Then the page shows no login and no information about the owner
```

**UI states:** the screen is itself the error state
**Notes:** The automated test uses the fake GitHub, because GitHub may refuse other accounts first (architecture §8, constraint 11). T-136 records what the real GitHub does.

### R-003 — Read-only connection through a private GitHub App
**Trace:** FR-2 / J1 · S1, S5 · Must · integration + E2E

**Description:** The system shall connect through one private GitHub App with read permission for Metadata, Contents, Issues and Pull requests, and shall refuse to work with more.

**Acceptance criteria**
```gherkin
Scenario: The permission summary
  When the owner opens the Connect step
  Then it lists Metadata, Contents, Issues and Pull requests, each marked "Read"
  And it lists no other permission

Scenario: The installation is found
  Given the App is installed on the owner's account
  When the owner returns from GitHub
  Then the step shows "Checking the installation…" and then continues to Scope
  And a `github_connected` event is stored

Scenario: A foreign or forged installation
  Given a setup URL with an `installation_id` of another account
  When the owner's browser opens it
  Then the parameter is ignored
  And only an installation whose account ID equals the owner's ID is accepted

Scenario: The App was given write access
  Given a connected instance and an installation whose `permissions` hold `contents: write`
  When `installation-reconcile` runs
  Then the connection has the status `excess_permissions`, and nothing is listed, imported or deleted
  And no token is given out, no sync is queued, and no app counts a failure
  And S1, S5 and S6 show "DevBoard's GitHub App has more access than it needs. Syncing has stopped. Set its permissions back to read-only on GitHub." with a link to the App settings, and all data stays readable

Scenario: The permissions are read-only again
  Given the status `excess_permissions`
  When a run finds exactly the four read permissions
  Then the status is `connected`, and the next tick queues the apps that are due

Scenario: The permission check fails
  Given a connected instance
  When GitHub answers the check with an error, or without readable permissions
  Then the status stays, and the next run checks again

Scenario: The first connection cannot be checked
  Given an instance that was never connected
  When GitHub answers the check with an error, or without readable permissions
  Then the status is not `connected`, and the next run checks again

Scenario: A sync is running when the access is found
  Given a running sync of an app
  When the connection gets the status `excess_permissions`
  Then this sync ends without storing anything, and the failure count of the app stays

Scenario: A change waits for the owner
  Given the App asks for write access and the owner has not accepted it on GitHub
  Then the installation still shows the four read permissions, and sync goes on

Scenario: The token answer lists write access
  Given the token answer lists a permission with `write`
  When the worker requests a token
  Then the token is discarded, and the sync that asked for it stores nothing of what it read and counts as no failure of its app
  And S1, S5 and S6 show the connection error of the last sync with a link to the App settings, until a sync succeeds
  And the connection keeps its status

Scenario: Return from GitHub without a session
  When `/github/setup` is opened without a session
  Then the answer is `303` to `/sign-in`

Scenario: The installation did not finish
  When the check finds no installation
  Then S1 shows "The GitHub App installation didn't finish. Retry, or install it from GitHub and return here."

Scenario: The installation is suspended
  When GitHub reports the installation as suspended
  Then S5 shows the connection as suspended and all data stays
```

**UI states:** default · loading · error · suspended
**Notes:** Only granted repositories are visible to DevBoard. Any level but `read` and any permission besides the four counts as too much, also an extra read permission. The check costs no extra request, because `installation-reconcile` reads the installation anyway (ADR-0002). API: `GET /v1/github-connection`, `POST /v1/github-connection/checks`.

### R-004 — Onboarding explains the scope and the personal-account limit
**Trace:** FR-2, FR-3 / J1 / NG8 · S1 · Must · E2E + component

**Description:** Onboarding shall let the owner choose how forks and archived repositories are handled, show what GitHub granted, and say that only repositories of the personal account are read.

**Acceptance criteria**
```gherkin
Scenario: The personal-account limit is stated
  When the owner opens the Connect step
  Then it shows "DevBoard reads repositories owned by your personal GitHub account. Organisation repositories aren't supported."
  And the README states the same limit in its setup section

Scenario: Default choices and live count
  Given 45 granted repositories of which 3 are forks and 2 are archived
  When the Scope step opens
  Then "Include forks" is off and "Include archived repositories" is on
  And the preview reads "42 repositories will be imported (3 forks excluded)"

Scenario: The preview follows the switches
  When the owner turns "Include forks" on
  Then the count updates to 45 within 200 ms plus one request, with an inline skeleton meanwhile

Scenario: GitHub controls the grant
  Given GitHub granted only selected repositories
  When the owner selects "All repositories"
  Then nothing is changed on GitHub or in DevBoard
  And the step says "GitHub controls which repositories DevBoard can read. Change this in the GitHub App settings." with a link that opens GitHub
  And "Start import" still imports what GitHub granted

Scenario: No repository was granted
  Given GitHub granted 0 repositories
  When the Scope step opens
  Then it shows "No repositories were shared with DevBoard" and "Adjust the GitHub App's repository access, then come back.", with "Open GitHub App settings"

Scenario: An organisation repository is ignored
  Given a listing that contains a repository whose owner is not the instance owner
  When repositories are listed
  Then that repository is neither counted nor imported

Scenario: Going back keeps the choices
  Given the owner changed both switches
  When the owner uses "Back" and then "Continue"
  Then both switches keep their values
```

**UI states:** default · loading (count skeleton) · empty (0 granted) · error (preview failed, with Retry)
**Notes:** Architecture §8, constraints 5 and 7. A-SP5 is unconfirmed. In an empty state the first sentence of the text is the heading (`ux-spec.md` §6, empty states).

### R-005 — First import with progress
**Trace:** FR-3 / J1 · S1, app shell · Must · E2E + integration + load

**Description:** The system shall import every chosen repository as an app, show the progress as "n of N", and survive failures of single repositories.

**Acceptance criteria**
```gherkin
Scenario: 100 repositories
  Given 100 granted public repositories in the fake GitHub
  When the owner starts the import
  Then all 100 are visible apps in under 2 minutes
  And the page shows "Importing 37 of 100 repositories" style progress and a `progressbar` with the same values
  And the live region announces every 10 repositories and the end
  And an `import_completed` event holds `repo_count` and `duration_ms`

Scenario: Some repositories fail
  Given 4 of 100 repositories answer with an error
  When the import ends
  Then S1 shows "96 of 100 imported. 4 repositories failed:" with the reason of each, and "Retry failed"
  And "Retry failed" imports only those 4

Scenario: The import stops
  Given the worker is killed after 37 repositories
  When the worker is back
  Then the 37 apps are still there and the import continues, or can be continued with "Resume import"

Scenario: Leaving the page
  When the owner opens the overview during the import
  Then the import continues and the top bar reads "Importing 37 of 100" at every width

Scenario: Starting twice
  Given an import is running
  When "Start import" is sent again
  Then the running import is returned and no second one starts

Scenario: The budget is used up
  Given the shared part of the budget has no room
  When the import continues
  Then the waiting items show the reason and the expected time, and finish when there is room
```

**UI states:** default · loading (indeterminate start) · partial (some failed) · error (stopped) · success summary
**Notes:** Star history and enrichment run after the import and are not part of the 2 minutes (ADR-0005). The first daily snapshot is written by the import.

### R-006 — Later grants and revoked access
**Trace:** FR-3, FR-4, NFR-8 / J1, J5 · S2, S5 · Must · integration

**Description:** The system shall compare the granted repositories with its apps at every sync interval and after installation webhooks. It shall add new ones, and delete the data of a repository only after a complete listing confirms that access is gone.

**Acceptance criteria**
```gherkin
Scenario: A repository is granted later
  Given an active instance with forks excluded
  When GitHub grants one normal repository and one fork
  Then the normal one becomes an app within one interval and the fork does not

Scenario: Access is revoked
  Given an app whose repository is missing from a complete, successful listing
  When `installation-reconcile` runs
  Then all rows of the app are deleted within one sync cycle and no exclusion entry is written
  And a new grant imports it again

Scenario: A failed listing deletes nothing
  Given page 2 of the listing fails
  When `installation-reconcile` runs
  Then no app is deleted

Scenario: The App is uninstalled
  Given `GET /app/installations/{id}` answers 404 and `GET /app` succeeds
  When `installation-reconcile` runs
  Then the data of all apps is deleted

Scenario: A request during a running reconcile is not lost
  Given a reconcile is running
  When five more requests arrive
  Then exactly one more run follows

Scenario: A purged repository stays out
  Given a repository on the exclusion list
  When it is granted again or listed by a reconcile that started before the purge
  Then it is not imported

Scenario: A renamed repository
  Given GitHub answers 301 and the returned ID matches
  When the app syncs
  Then the new name is stored
  And if the ID differs, the answer is discarded, the sync counts as a failure of the app, and a reconcile runs
  And the reason shown for it does not say that access was revoked
```

**UI states:** n/a (the results appear on S2 and S5)
**Notes:** A-AR4 is unconfirmed. Inserts and deletes follow the `instance_state` lock (ADR-0007).

### R-007 — Hide and unhide an app
**Trace:** FR-4 / J1 · S2, S3, S5, S7, S8 · Should · E2E + integration

**Description:** The owner shall be able to hide an app at once, undo it, and restore it at any time. A hidden app is not synced.

**Acceptance criteria**
```gherkin
Scenario Outline: Hiding from every entry point
  When the owner chooses "Hide" for owner/repo from <place>
  Then the app leaves the overview, the inbox, the sync center and the search at once, without a dialog
  And a toast says "owner/repo hidden. It won't sync until you unhide it." with "Undo" for 10 seconds
  And counts, the attention strip and the inbox badge update
  And focus moves to <focus>

  Examples:
    | place                          | focus                                 |
    | the row menu on S2             | the next row's app link               |
    | the card menu on S2            | the next card's app link              |
    | the header menu on S3          | the heading of S2                     |
    | the command palette on S3      | the heading of S2                     |
    | Settings › Apps                | the next "Hide" button                |

Scenario: Undo
  When the owner uses "Undo" within 10 seconds
  Then the app is back where the sort puts it and the toast says "owner/repo restored."

Scenario: Unhide later
  When the owner uses "Unhide" in Settings › Apps or on S8
  Then the app is visible again, a sync starts, and the toast says "owner/repo restored. Syncing now."

Scenario: A sync is running while the app is hidden
  Given a sync of the app is in progress
  When the app is hidden
  Then the sync result is discarded and no further scheduled sync starts for it

Scenario: Hiding fails
  When the request fails
  Then the app returns to its place and a toast that stays says "Couldn't hide owner/repo." with "Retry"

Scenario: The last visible app is hidden
  Then S2 shows "No apps to show" and focus moves to that heading
```

**UI states:** default · pending (optimistic) · error (rollback) · empty (no visible or no hidden apps)
**Notes:** A-UX9 is unconfirmed. API: `PATCH /v1/apps/{appId}`.

### R-008 — Purge a hidden app
**Trace:** FR-4, NFR-8 / J1 · S5 · Should · integration + E2E

**Description:** The owner shall be able to delete all data of a hidden app. Only the repository ID stays, so the app is not imported again.

**Acceptance criteria**
```gherkin
Scenario: Purge
  Given a hidden app with issues, PRs, releases, files, snapshots, contributors and a finished sync
  When the owner confirms "Purge data" in the dialog
  Then no table holds a row of that repository except its ID in `excluded_repositories`, apart from jobs, which hold only DevBoard's own random ID and go after about 25 hours
  And the row reads "Purged repository · ID 123456789" and "Purged", without a name or a date
  And the toast says "Data purged for owner/repo."

Scenario: The dialog
  When the owner opens "Purge data…"
  Then the dialog names what is deleted, "Cancel" has focus, and Esc closes it without a change

Scenario: Only hidden apps can be purged
  When a purge is requested for a visible app
  Then the answer is 409 and nothing is deleted

Scenario: The purge is rolled back
  When the database reports an error before the commit
  Then the answer is 503 with `rolled_back`, all rows are still there
  And the dialog stays open with "The purge didn't finish. Nothing was purged." and "Try again"

Scenario: The clean-up of unused people fails
  Given the purge has committed
  When the later clean-up fails 5 times
  Then the answer is still 204, only a code is logged, and the next reconcile repeats the clean-up

Scenario Outline: Work in progress cannot bring data back
  Given <work> started before the purge
  When it finishes after the purge
  Then no row of the purged repository exists

  Examples:
    | work                              |
    | a sync of the app                 |
    | an installation reconcile         |
    | a star backfill of the app        |

Scenario: Unhide a purged repository
  When the owner uses "Unhide and re-import"
  Then the exclusion is removed and the app is imported from scratch, also if it is a fork or archived
```

**UI states:** default · pending ("Purging…", dialog locked) · error (rolled back) · unknown result (R-009) · success
**Notes:** p95 under 500 ms (NR-004). A-UX10 is unconfirmed. The full leak search is NR-013.

### R-009 — The result of a purge is unknown
**Trace:** FR-4, NFR-8 / J1 · S5 · Should · component + integration

**Description:** When the answer to a purge is lost, the UI shall find out the real result and shall not guess.

**Acceptance criteria**
```gherkin
Scenario Outline: The answer is lost
  When a purge ends with <event>
  Then the dialog stays locked and shows "Checking whether it finished…"
  And the same request is sent again, up to 3 times

  Examples:
    | event                                 |
    | a lost connection                     |
    | no answer for 15 seconds              |
    | 503 with the code `result_unknown`    |

Scenario Outline: The repeat gives a result
  When the repeated request answers <status>
  Then the UI shows <result>

  Examples:
    | status              | result                                                                                        |
    | 204                 | the normal success of R-008                                                                   |
    | 404                 | the normal success of R-008, because the app is gone                                          |
    | 409                 | "This app was made visible in another tab, so it wasn't purged.", and both app lists reload   |
    | 503 `rolled_back`   | "The purge didn't finish. Nothing was purged." with "Try again"                               |

Scenario: Still no result
  When all 3 repeats give no answer
  Then the dialog shows "We couldn't confirm whether the purge finished. Check your connection." with "Check again"
  And it says neither that data was purged nor that nothing was purged
  And "Check again" starts the 3 repeats again
```

**UI states:** checking · unconfirmed · resolved
**Notes:** Architecture §8, constraint 10. The texts are A-SP6, unconfirmed. Each state is announced in the dialog's `role="status"`, and focus moves to the final message.

### R-010 — The overview lists every visible app
**Trace:** FR-5, NFR-2, NFR-9 / J2 · S2 · Must · E2E + integration + visual

**Description:** The system shall show every visible app with name, description, status, latest release (tag and date), open issues count, PRs awaiting review count, last commit date and primary links, at every width.

**Acceptance criteria**
```gherkin
Scenario Outline: All fields at every width
  Given 60 apps with long names, long descriptions and 44-character tags
  When the overview is opened at <width>
  Then it uses the <layout> and every FR-5 field of every app is present
  And the page has no horizontal overflow

  Examples:
    | width | layout         |
    | 320   | card list      |
    | 768   | compact table  |
    | 1024  | compact table  |
    | 1440  | wide table     |

Scenario: Missing values
  Given an app without a release, description or commit
  Then each missing value shows "—" with a text for screen readers, for example "No releases"

Scenario: Open issues do not include PRs
  Given a repository with 2 open issues and 3 open PRs
  Then "Open issues" shows 2

Scenario: Loading
  When the data is not there yet
  Then the header, toolbar and table head show at once, with 10 two-line skeleton rows, or 5 card skeletons below 768 px
  And the region has `aria-busy="true"`

Scenario: No visible app
  Then S2 shows "No apps to show" with "Import repositories" and "Show hidden apps"

Scenario: The page cannot load its data
  When the database read fails
  Then S2 shows "Couldn't load your apps. Your data is safe — this is a display error." with "Retry"

Scenario: Long lists
  Given 200 apps
  Then only visible rows are rendered, the focused row and 5 rows on each side stay mounted
  And Tab and Shift+Tab reach every row in order

Scenario: The summary strip
  Given 7 flagged apps, 12 waiting PRs, 9 waiting issues and 2 apps in the sync error state
  Then the strip reads "7 apps need attention", "12 PRs awaiting review", "9 unanswered issues" and "2 sync errors", each linked as in S2
  And a value of 0 is plain text without a link
```

**UI states:** default · loading · empty · error · partial (stale banner, R-036; "Sync failed" per app)
**Notes:** Row heights follow A-UX12, the toolbar A-UX14 (both unconfirmed). "Sync failed" uses the sync error state (R-036), not a single failed sync (architecture §8, constraint 9). An `overview_viewed` event holds `app_count` and `render_ms`.

### R-011 — Derived status
**Trace:** FR-6 / J2 · S2, S3 · Must · unit

**Description:** The system shall derive one status per app from ordered rules: Archived, Idea, Building, Released, Maintained.

**Acceptance criteria**
```gherkin
Scenario Outline: Rule table
  Given a repository with archived=<archived>, latest release age <release>, workflow stage <stage> and <commits> commits
  Then its derived status is <status>

  Examples:
    | archived | release   | stage          | commits | status     |
    | yes      | 3 days    | qa             | 900     | Archived   |
    | no       | none      | design         | 40      | Idea       |
    | no       | none      | specification  | 40      | Idea       |
    | no       | none      | none           | 5       | Idea       |
    | no       | none      | none           | 6       | Building   |
    | no       | none      | implementation | 3       | Building   |
    | no       | 0 days    | none           | 900     | Released   |
    | no       | 30 days   | none           | 900     | Released   |
    | no       | 31 days   | none           | 900     | Maintained |
    | no       | 3 days    | design         | 40      | Released   |

Scenario: A pre-release counts as published
  Given the only release is a pre-release from 3 days ago
  Then the status is Released

Scenario: A draft release does not count
  Given the only release is a draft
  Then the status is not Released or Maintained

Scenario: Invalid workflow state
  Given `workflow/state.json` is invalid
  Then the stage counts as "none"

Scenario: Not by colour alone
  Then every status shows its text label and its fixed icon
```

**UI states:** n/a (a value inside S2 and S3)
**Notes:** The status is computed on read, and the current time is a parameter. 30 days means 30 × 24 hours. A-AR3 is unconfirmed.

### R-012 — `.devboard.yml` overrides
**Trace:** FR-7 / J2, J3 · S2, S3 · Should · unit + integration + E2E

**Description:** The system shall read an optional `.devboard.yml` that can set the status and add or override links.

**Acceptance criteria**
```gherkin
Scenario: A valid file
  Given a file that sets `status: maintained` and the links docs, demo, site, package and one custom link
  When the app syncs
  Then the status is Maintained, S2 shows ".devboard.yml" and S3 shows "set in .devboard.yml"
  And all five links show, and the file's links replace derived links of the same type

Scenario: An unknown key
  Given line 4 has the unknown key `stauts`
  Then the whole file is ignored
  And S3 shows "`.devboard.yml` couldn't be parsed (line 4: unknown key `stauts`). Using derived values."

Scenario Outline: Unsafe or wrong content
  Given a file with <content>
  Then the file is ignored with a warning, and the sync of the app still succeeds

  Examples:
    | content                                  |
    | a `javascript:` or `data:` link          |
    | a custom YAML tag                        |
    | an alias (alias limit 0)                 |
    | a status that is not one of the five     |
    | more than 1 MB                           |

Scenario: The file is removed
  When the next sync finds no file
  Then the derived status and links are back and the warning is gone

Scenario: The file reaches the overview
  Given a repository whose `.devboard.yml` sets `status: maintained`
  When a sync is stored
  Then the status of the app is Maintained, and after the file is removed the next stored sync brings the derived status back
```

**UI states:** default · error (parse warning)
**Notes:** Only `http:` and `https:` links. The status from the file is used by all other rules (A-SP8, unconfirmed).

### R-013 — Attention score, sorting and filtering
**Trace:** FR-8 / J2 · S2 · Must · unit + E2E

**Description:** The system shall compute the attention score, sort by it by default, offer the other sorts and a status filter, and keep the state in the URL.

**Acceptance criteria**
```gherkin
Scenario Outline: Points
  Given an app with <facts>
  Then its score is <score>

  Examples:
    | facts                                                                   | score |
    | 1 PR waiting 10 days                                                    | 5     |
    | 1 PR waiting exactly 7 days                                             | 1     |
    | 1 issue waiting exactly 48 hours                                        | 1     |
    | 2 issues waiting 3 days                                                 | 6     |
    | sync error state and 1 PR waiting 2 days                                | 5     |
    | Maintained, release 181 days old, a commit after it                     | 2     |
    | Maintained, release 181 days old, no commit after it                    | 0     |
    | Archived with 3 open PRs waiting 30 days                                | 0     |
    | one failed sync, not yet in the sync error state                        | 0     |

Scenario: Default order and tie-break
  Given A (1 PR waiting 10 days), B (2 issues waiting 3 days) and C (sync error state and 1 PR waiting 2 days)
  When the overview opens without parameters
  Then the order is B, A, C

Scenario: Further tie-breaks
  Given two apps with the same score and no waiting item
  Then the one with the later commit comes first, and with equal commits the name A–Z decides

Scenario: The URL keeps the state
  When the owner sorts by name, filters by Building and reloads
  Then the URL holds `sort=name&status=building` and the same rows show in the same order

Scenario: Unknown values in the URL
  Given `?sort=foo&status=bar`
  Then the defaults are used and the page does not fail

Scenario: No match
  Then S2 shows "No apps match" with the active search and filter, "Clear search" and "Clear filters"
```

**UI states:** default · empty (no match)
**Notes:** Sorts: attention, name, last activity, latest release. Below 1440 px the `Select` offers every sort. The result count is announced once ("12 apps shown").

### R-014 — The score breakdown opens as a popover
**Trace:** FR-8, NFR-4 / J2 · S2 · Must · component + E2E

**Description:** The system shall explain each score in a popover. FR-8 says "tooltip"; the approved design uses a popover (**A-UX13, unconfirmed**), because its links must be reachable by touch and keyboard.

**Acceptance criteria**
```gherkin
Scenario Outline: Opening
  Given an app with score 6
  When the owner <action> the score
  Then a popover opens and focus moves into it
  And it lists one line per rule, for example "+5 PR #42 waiting 10 d", linked to the item on GitHub
  And the points of all lines add up to 6

  Examples:
    | action                       |
    | clicks                       |
    | taps                         |
    | presses Enter on             |
    | presses Space on             |

Scenario: Closing
  When the owner presses Esc
  Then the popover closes and focus is back on the score

Scenario: Hover alone
  When the pointer only rests on the score
  Then no breakdown opens, and the button's name says "Attention score 6, show breakdown"

Scenario: An archived app
  Then the score shows a muted "0" and the breakdown says "Archived apps always score 0"

Scenario: The breakdown cannot load
  Then the popover shows "Couldn't load the breakdown." with "Retry"
```

**UI states:** closed · open · loading · error · zero · archived
**Notes:** Data: `GET /v1/apps/{appId}/attention`, computed by the same function as the list.

### R-015 — "Needs attention" flag
**Trace:** FR-9 / J2 · S2 · Should · unit + component

**Description:** The system shall flag an app when a PR has waited more than 7 days or a community issue more than 48 hours.

**Acceptance criteria**
```gherkin
Scenario Outline: Thresholds
  Given an app with <item>
  Then the flag is <flag>

  Examples:
    | item                                  | flag |
    | a PR waiting 7 days and 1 minute      | on   |
    | a PR waiting exactly 7 days           | off  |
    | an issue waiting 48 hours and 1 minute| on   |
    | an issue waiting exactly 48 hours     | off  |
    | a draft PR waiting 20 days            | off  |
    | an issue by a bot waiting 20 days     | off  |

Scenario: Text and reason
  Then the flag shows "Needs attention" with an icon, and its accessible name holds the reason, for example "PR #42 has waited 10 days"

Scenario: A sync error alone
  Given an app in the sync error state without waiting items
  Then the flag is off and "Sync failed" shows instead

Scenario: Filter
  When the owner opens `/?attention=true`
  Then only flagged apps show, with a removable "Needs attention" chip
```

**UI states:** on · off
**Notes:** An archived app is never flagged.

### R-016 — Search on the overview
**Trace:** FR-10 / J2 · S2 · Should · unit + E2E + performance

**Description:** The system shall filter the overview by text in name, description and topics while the owner types.

**Acceptance criteria**
```gherkin
Scenario: Fast filter
  Given 200 apps
  When the owner types one more character
  Then the list is updated within 100 ms

Scenario Outline: What is searched
  Given an app that has "cli" only in its <field>
  When the owner searches "CLI"
  Then the app is listed

  Examples:
    | field       |
    | name        |
    | description |
    | topics      |

Scenario: Vietnamese text
  Given an app described as "Ứng dụng ghi chú"
  When the owner searches "ứng dụng", typed in composed or decomposed Unicode form
  Then the app is listed

Scenario: The query is in the URL
  When the page is reloaded with `?q=cli`
  Then the field holds "cli" and the list is filtered

Scenario: No match
  Then S2 shows an empty state with "Clear search", which empties the field and the URL and keeps focus in the field
```

**UI states:** default · empty (no match)
**Notes:** The search runs in the browser. The query is never sent to a log (NR-014).

### R-017 — App detail header and tabs
**Trace:** FR-11 / J3 · S3 · Must · E2E + component

**Description:** The system shall show an app's header with every available field and link, and four tabs that each have their own URL.

**Acceptance criteria**
```gherkin
Scenario: All fields
  Given an app with description, status, topics, stars, forks, licence, homepage, docs, a public package and one custom link
  When its page opens
  Then every field and link shows
  And last commit and last sync show the relative and the absolute date as visible text

Scenario: External links
  Then each opens in a new tab with `rel="noopener noreferrer"`
  And its accessible name ends with "(opens GitHub)" or "(opens external site)"

Scenario: Missing fields
  Given an app without licence, topics and homepage
  Then no empty label or broken link shows

Scenario: Tabs
  When the owner moves with the arrow keys to Releases
  Then the URL ends with `/releases`, the panel shows, and focus stays on the tab
  And a reload opens the same tab

Scenario: One tab fails
  When only the releases cannot be read
  Then that panel says "Couldn't load releases." with "Retry" and the other tabs work

Scenario: The app cannot be loaded
  Then the page shows "Couldn't load owner/repo. Your data is safe — this is a display error." with "Retry" and "Go to overview"
```

**UI states:** default · loading (skeletons) · error (page, one tab) · partial (stale) · not found or hidden (R-044)
**Notes:** Upper and lower case in the URL do not matter.

### R-018 — Roadmap from the first source found
**Trace:** FR-12 / J3 · S3 · Must · unit + integration + E2E

**Description:** The system shall show the roadmap from the first of five sources and name the source.

**Acceptance criteria**
```gherkin
Scenario Outline: Order of the sources
  Given a repository that has <present>
  Then the roadmap comes from <source> and the label names it

  Examples:
    | present                                                             | source                              |
    | all five sources                                                    | ROADMAP.md                          |
    | docs/roadmap.md, docs/product/roadmap.md, a PRD, milestones         | docs/roadmap.md                     |
    | docs/product/roadmap.md, a PRD, milestones                          | docs/product/roadmap.md             |
    | a PRD with a "Release plan" section, milestones                     | "Release plan" in docs/product/prd.md |
    | a PRD without that section, milestones                              | GitHub milestones                   |

Scenario: Milestones
  Given an open milestone with 3 closed and 1 open issue
  Then it shows its title, due date and "75%" with a progress bar

Scenario: Milestone changes without a push
  When an issue is closed, a milestone is edited, or the first milestone is created
  Then the change shows within one sync interval

Scenario: No source
  Then the section says "No roadmap found" and "DevBoard looked in ROADMAP.md, docs/roadmap.md, docs/product/roadmap.md, the PRD's Release plan, and GitHub milestones."

Scenario: A file that is too large or takes too long
  Given `ROADMAP.md` is larger than 1 MB, or its parse takes more than 5 seconds
  Then the section shows a warning that names the file, and the rest of the sync succeeds

Scenario: A file that cannot be processed
  Given a file whose parse ends with the code `failed`
  Then the section shows the warning for files that cannot be processed, and the rest of the sync succeeds
```

**UI states:** default · loading · empty · error (warning)
**Notes:** Content passes the pipeline of NR-010. An empty file (only white space) counts as not found. 1 MB is the limit for the download; large files can reach the 5 seconds earlier. The texts of the warnings and the split of the empty state into a heading and a sentence are in `ux-spec.md` S3 and §6.

### R-019 — User journeys from the PRD
**Trace:** FR-13 / J3 · S3 · Must · unit + E2E

**Description:** The system shall show the journeys table of `docs/product/prd.md` in structured form, with fallbacks.

**Acceptance criteria**
```gherkin
Scenario: A workflow PRD
  Given a PRD with a table that has ID, persona, journey and priority columns
  Then each journey shows with these four values

Scenario: The table cannot be read
  Given a PRD whose journeys section has no such table
  Then the section shows as sanitised Markdown with "Couldn't read a journeys table, so the section is shown as written."

Scenario Outline: Other files
  Given no `docs/product/prd.md` and a file <file>
  Then the journeys come from <file> and the label names it

  Examples:
    | file                       |
    | docs/ux/user-journeys.md   |
    | docs/design/ux-spec.md     |

Scenario: No file
  Then the section says "No user journeys found" and "Checked docs/product/prd.md, docs/ux/user-journeys.md, docs/design/ux-spec.md."

Scenario: Hostile cell content
  Given a cell with a script tag
  Then it is shown without effect and no script runs
```

**UI states:** default · fallback · loading · empty
**Notes:** The heading and the sentence of the empty state follow `ux-spec.md` §6.

### R-020 — Workflow stage timeline
**Trace:** FR-14 / J3, J2 · S3 · Should · unit + component

**Description:** The system shall show the lifecycle stage, each stage's status and its gate approval from `workflow/state.json`, read-only.

**Acceptance criteria**
```gherkin
Scenario: A valid file
  Given a state file with `current_stage` "implementation"
  Then nine stages show in order, "Implementation" is marked "Current" with `aria-current="step"`, and approved stages say "Approved"

Scenario Outline: An invalid file
  Given a file that <problem>
  Then no timeline shows, and a warning says "workflow/state.json was ignored: it <text>."

  Examples:
    | problem                      | text                                 |
    | is larger than 1 MB          | is larger than 1 MB                  |
    | does not match the schema    | doesn't match the expected schema    |
    | is not JSON                  | doesn't match the expected schema    |

Scenario: No file
  Then the page has no workflow section and no warning

Scenario: Unknown extra fields
  Then they are ignored and never stored
```

**UI states:** default · warning · absent
**Notes:** The schema follows this workflow's `workflow/state.json`; fixtures cover a stage that is blocked or failed.

### R-021 — Releases
**Trace:** FR-15 / J3 · S3 · Must · integration + E2E

**Description:** The system shall list the 10 most recent published releases with tag, date and sanitised notes.

**Acceptance criteria**
```gherkin
Scenario: More than ten releases
  Given 14 published releases and 1 draft
  Then the 10 newest published ones show, newest first, and the first has a "Latest" badge
  And each has its tag, relative and absolute date and "View on GitHub"

Scenario Outline: A link that does not lead to github.com
  Given GitHub gives <item> of `owner/repo` with a link to another host
  Then the sync succeeds, and the stored link is <link>

  Examples:
    | item              | link                                          |
    | the release `v1`  | https://github.com/owner/repo/releases/tag/v1 |
    | the milestone 2   | https://github.com/owner/repo/milestone/2     |
    | the issue 3       | https://github.com/owner/repo/issues/3        |
    | the pull request 4 | https://github.com/owner/repo/pull/4         |

Scenario: Hostile notes
  Given notes with a script, an `onerror` handler and a `javascript:` link
  Then nothing runs, no request leaves the page, and the text stays readable

Scenario: Long notes
  Then they are cut to 6 lines with "Show more", which works by keyboard and has `aria-expanded`

Scenario: No release
  Then the tab says "No published releases yet" and "Releases you publish on GitHub appear here."

Scenario: A deleted release
  When a release is deleted on GitHub
  Then it is gone after the next sync

Scenario Outline: Release notes that cannot be shown
  Given notes that <problem>
  Then the tab says <text>

  Examples:
    | problem                    | text                                                              |
    | are larger than 1 MB       | The release notes aren't shown: they are larger than 1 MB.        |
    | take more than 5 seconds   | The release notes aren't shown: they took too long to process.    |
    | cannot be processed        | The release notes aren't shown: they couldn't be processed.       |
```

**UI states:** default · loading · empty · error · partial (notes not shown)
**Notes:** The heading and the sentence of the empty state follow `ux-spec.md` §6.

### R-022 — Packages of public repositories
**Trace:** FR-16 / J3, J2 · S3, S2 · Should · unit + integration

**Description:** The system shall detect npm and PyPI packages of public repositories and show the registry link and the latest version.

**Acceptance criteria**
```gherkin
Scenario Outline: Detection
  Given a public repository with <manifest>
  Then <result>

  Examples:
    | manifest                                         | result                                       |
    | `package.json` with a name                       | the npm link and latest version show         |
    | `package.json` with `private: true`              | no npm package shows                         |
    | `pyproject.toml` with `[project].name`           | the PyPI link and latest version show        |
    | both files                                       | both packages show                           |
    | a name that breaks the registry's name rules     | no lookup is made and no package shows       |

Scenario: The registry fails
  Given the registry times out after 10 seconds or answers with an error
  Then the link shows with "Version unavailable — registry lookup failed", and the failure is logged with a code

Scenario: The name was never published
  Given the registry answers 404
  Then the package counts as not published and no package shows

Scenario: A false answer
  Given the registry returns a version of 5,000 characters or with markup
  Then the answer is refused like a failed lookup
```

**UI states:** default · empty (no card) · partial (lookup failed)
**Notes:** Requests go only to `registry.npmjs.org` and `pypi.org`.

### R-023 — Packages of private repositories stay private
**Trace:** FR-16, NFR-8 / J3 · S3, S2 · Should · integration

**Description:** The system shall never send the package name of a private repository to a registry, and shall not offer a link that would.

**Acceptance criteria**
```gherkin
Scenario: A private repository
  Given a private repository with a package name
  When the app syncs
  Then 0 requests go to npm and PyPI
  And S3 shows the name with "Version not checked for private repositories", without a version and without a registry link
  And S2 and the actions menu have no package link
  And the API answer holds neither a version nor a registry URL

Scenario: Public becomes private while a lookup waits
  Given a lookup is queued
  When the repository becomes private before it runs
  Then 0 requests go to the registries and the stored version is deleted

Scenario: The visibility check fails
  When the read of the repository right before the lookup fails
  Then no lookup is made

Scenario: Private becomes public
  When a sync sees the change
  Then exactly 1 registry request follows and the version shows
```

**UI states:** private note
**Notes:** Architecture §8, constraint 6. "Version unavailable — registry lookup failed" must not show here.

### R-024 — Community activity of an app
**Trace:** FR-17, FR-19 / J3 · S3 · Must · integration + E2E

**Description:** The system shall show counts, the 10 most recent issues and PRs, the contributor count and the top 10 contributors.

**Acceptance criteria**
```gherkin
Scenario: Counts match GitHub
  Given a fixture repository with 7 open issues, 3 open PRs and 23 contributors
  When it has synced
  Then the tab shows 7, 3 and 23

Scenario: Lists
  Then at most 10 issues and 10 PRs show, with title, state, author, age and absolute date, each linked to GitHub

Scenario: Contributors
  Then the top 10 show with avatar, login and number of contributions, in descending order

Scenario: Avatars are blocked
  Then initials show in the same size and nothing moves

Scenario: Nothing there
  Then the tab says "No open issues or pull requests" and "New issues and pull requests appear here after the next sync."

Scenario: An unknown author
  Given an issue whose GitHub account was deleted
  Then it shows "Unknown author" and the sync succeeds
```

**UI states:** default · loading · empty · error
**Notes:** Order and state follow A-SP7 (unconfirmed). Contributor counts read at most 5 pages; above that the tab shows "500+". GitHub links only the first 500 addresses of authors to accounts, so this may never show; T-136 looks at the real answer. The empty state has one more sentence under its heading (`ux-spec.md` S3 and §6).

### R-025 — Star history backfill
**Trace:** FR-18, FR-27 / J3 · S3 · Should · integration + E2E

**Description:** The system shall fill in past stars from GitHub's star-history endpoint in the background, without ever reading who starred.

**Acceptance criteria**
```gherkin
Scenario: Backfill
  Given a fixture repository with 120 stars over several weeks
  When the backfill completes
  Then the daily increases of the cumulative series match the fixture's daily counts
  And no "Partial history" badge shows

Scenario: Running or failed
  Given a backfill that is not complete
  Then the chart starts at the first sync with the badge "Partial history"
  And it says "Star history is still loading from GitHub", or after a failure "Star history could not be loaded. Showing data since 3 Dec 2026"

Scenario Outline: Never a false zero
  Given a repository with 120 stars
  When the endpoint answers with <answer>
  Then no history rows are kept, the status is failed, the chart does not show zero stars
  And the daily full pass tries again, and the app is not in the sync error state

  Examples:
    | answer                                  |
    | an empty list                           |
    | only zeros                              |
    | 403                                     |
    | 422                                     |
    | a week whose days do not add up         |

Scenario: Totals differ
  Given the history adds up to 118 and the current total, read at the same moment, is 120
  Then the chart says "GitHub's history adds up to 118 stars; the current total is 120."
  And the note goes away once the numbers agree

Scenario Outline: A new star is not a difference
  When a star arrives <moment>
  Then no note shows

  Examples:
    | moment                                          |
    | after the import and before the backfill ends   |
    | between the two count requests                  |

Scenario: Stop and resume
  Given the backfill stopped after page 1, and a new week has started since
  When it resumes
  Then the result equals an uninterrupted backfill

Scenario: The budget is reached
  Then the backfill pauses, scheduled sync keeps its pace, and the backfill resumes later

Scenario: No identity
  Then no request goes to `/stargazers` itself, and no login or user ID from a star is stored
```

**UI states:** partial (running) · partial (failed) · complete · totals note
**Notes:** The panel says "Days follow GitHub's calendar, which may differ from yours." (architecture §8, constraint 8). The live behaviour of the endpoint is checked by a person in T-136.

### R-026 — Daily history and accessible charts
**Trace:** FR-18, NFR-4 / J3 · S3 · Should · integration + E2E

**Description:** The system shall store stars, forks, open issues and contributors once a day per visible app and show them as charts with a table alternative.

**Acceptance criteria**
```gherkin
Scenario: Daily points
  Given N daily snapshots
  Then the forks, issues and contributors charts show N points and "History since 3 Dec 2026"

Scenario: The worker was down at 00:10 UTC
  When it starts later that day
  Then the missing row of that day is written once
  And a day without any running worker stays a gap; it is not invented

Scenario: Table view
  When the owner switches a panel to "Table"
  Then a table with the same dates and values replaces the chart, and it works by keyboard

Scenario: Text summary
  Then each chart has a summary for screen readers with current value, change and start date

Scenario: Only one point
  Then the panel shows the value and "No history yet"

Scenario: The panel cannot load
  Then only that panel shows an error with "Retry"
```

**UI states:** default · loading · empty · partial · error · table
**Notes:** Snapshot days are UTC. Recharts loads only on this tab and on the response-time chart.

### R-027 — What belongs in the inbox
**Trace:** FR-19 / J4 · S4 · Must · unit + integration

**Description:** The system shall list open community issues without an owner response and open, non-draft PRs that await the owner, across all visible apps, and mark first-time contributors.

**Acceptance criteria**
```gherkin
Scenario Outline: Membership
  Given <item>
  Then it is <where>

  Examples:
    | item                                                        | where            |
    | an open issue by a contributor, no owner comment            | in the inbox     |
    | an open issue by a contributor, answered by another user    | in the inbox     |
    | an open issue that the owner has commented on               | not in the inbox |
    | an open PR by a contributor, not reviewed                   | in the inbox     |
    | an open PR with an owner review or review comment           | not in the inbox |
    | a draft PR                                                  | not in the inbox |
    | an item by the owner                                        | not in the inbox |
    | an item by a `[bot]` account                                | not in the inbox |
    | an item in a hidden app                                     | not in the inbox |
    | a closed issue                                              | not in the inbox |

Scenario: The owner answers on GitHub
  When the owner comments or reviews and the app syncs
  Then the item is gone from the inbox

Scenario: A PR leaves draft
  Then it waits since the moment it became ready, not since it was opened

Scenario Outline: First-time contributor
  Given an author whose earlier items in the repository are <earlier>
  Then the badge "First-time contributor" is <badge>

  Examples:
    | earlier              | badge   |
    | none                 | shown   |
    | one unmerged PR      | shown   |
    | one merged PR        | absent  |
    | one issue            | absent  |
    | refused by GitHub    | absent  |

Scenario: The owner's answer is the 60th comment
  Then the item is still recognised as answered, because further comment pages are read
```

**UI states:** see R-028
**Notes:** More than 120 comments without an owner answer: the item stays in the inbox. A-AR5 applies: an answered PR does not return after new commits.

### R-028 — Inbox list, filters and stable layout
**Trace:** FR-20, NFR-1 / J4 · S4 · Must · E2E + component + visual

**Description:** The system shall sort the inbox by waiting time, combine the filters app, type and first-time contributor in the URL, and keep the layout still while it loads.

**Acceptance criteria**
```gherkin
Scenario: Order and waiting time
  Given items waiting 10 days, 3 days and 5 hours
  Then they show in this order with "waiting 10 d", "waiting 3 d", "waiting 5 h" and the absolute start as visible text
  And each title links to GitHub and stores an `inbox_item_opened` event when opened

Scenario: Filters
  When the owner filters by app "cli-tool", type "PRs" and "First-time contributors only"
  Then only items that match all three show, the live region reads the count, and a reload keeps the filters

Scenario: Empty
  Given nothing is waiting
  Then the page says "All caught up" and "No community issues or pull requests are waiting on you. Last synced 3 min ago."

Scenario: No match
  Then the page says "No items match these filters." with "Clear filters"

Scenario Outline: Skeletons have the height of real items
  Given the viewport is <width> wide
  When the inbox loads
  Then 8 skeletons of <height> show with `aria-busy="true"`
  And the median height of the items in the standard fixture is within 16 px of <height>
  And the cumulative layout shift of the page is below 0.1

  Examples:
    | width | height |
    | 320   | 160 px |
    | 767   | 160 px |
    | 768   | 96 px  |
    | 1024  | 96 px  |
    | 1440  | 96 px  |

Scenario: Long content
  Given a first-time contributor with a 39-character login and a long app name
  Then the item grows, nothing is cut except the title, and nothing overflows at 320 px

Scenario: The list cannot load
  Then the page says "Couldn't load the inbox." with "Retry", and items already loaded stay visible

Scenario: Some apps failed to sync
  Given 2 apps in the sync error state
  Then a warning says "2 apps failed to sync, so their items may be out of date." with "Sync details"

Scenario: More than one page
  Given 260 waiting items
  Then further pages load with the cursor, no item is missing or doubled, and more than 100 rows are virtualised
```

**UI states:** default · loading · empty (caught up) · empty (no match) · error · partial
**Notes:** `InboxItem` is **56 px at least and grows**. Its real height was measured at 96 to 116 px at 1024 and 148 to 186 px at 320 (design gate, finding 1), so "56 px / 2-line card" in the design documents must not be used for skeletons. T-093 measures the built item and corrects the two heights (A-SP3, unconfirmed). The heights are Tailwind spacing steps on the 4 px token.

### R-029 — Dismiss an inbox item
**Trace:** FR-21 / J4 · S4 · Could · integration + E2E

**Description:** The owner shall be able to dismiss an item locally until it has new activity on GitHub.

**Acceptance criteria**
```gherkin
Scenario: Dismiss and undo
  When the owner dismisses an item
  Then it leaves the list, focus moves to the next item, and a toast says "Dismissed until there's new activity." with "Undo" for 10 seconds

Scenario: New activity
  Given a dismissed item
  When a comment or commit arrives and the app syncs
  Then the item is back

Scenario: Show dismissed
  When the owner turns "Show dismissed" on
  Then dismissed items show with a "Dismissed" badge and "Restore", and do not count

Scenario: The request fails
  Then the item returns and a toast that stays offers "Retry"
```

**UI states:** default · dismissed · error
**Notes:** Could priority: T-097 is dropped first if time is short. Nothing is written to GitHub.

### R-030 — Time to first response
**Trace:** FR-22 / J4 · S4, S3 · Should · unit + E2E

**Description:** The system shall show the median time to the first owner response over the last 30 and 90 days, per app and for the portfolio, with the 48-hour target.

**Acceptance criteria**
```gherkin
Scenario: The median
  Given answers in the window after 2, 10, 31, 50 and 400 hours
  Then the median is 31 h and the text reads "Median first response: 31 h (30 days) · target 48 h"

Scenario: An even number of answers
  Given answers after 10 and 20 hours
  Then the median is 15 h

Scenario: The window uses the time of the answer
  Given an issue opened 100 days ago and answered 10 days ago
  Then it counts in both windows

Scenario: A comment before a review
  Given an owner comment that is the 30th comment of a PR, and a later review by the owner
  Then the time of the comment counts

Scenario: What does not count
  Then items by the owner or bots, and items without an answer, are left out

Scenario: Met or not met
  Then the result is given as text and icon, not by colour alone

Scenario: No data
  Then the card says "No community issues or PRs were answered in this period."

Scenario: The table view
  Then the chart can be switched to a table with the same values
```

**UI states:** default · loading · empty · error

### R-031 — Scheduled sync keeps data within 15 minutes
**Trace:** FR-23, NFR-3 / J5 · S5, S6 · Must · integration + simulation + soak

**Description:** The system shall sync every visible app on fixed slots, with conditional requests, so that no healthy app gets older than 15 minutes in normal running. R-032 says which apps are healthy and what happens while others fail.

**Acceptance criteria**
```gherkin
Scenario: Two-hour soak
  Given 50 visible apps, a running worker and a working GitHub
  When scheduled sync runs for 2 hours
  Then the age of every app stays at 15 minutes or less
  And unchanged resources answer 304, and the 304 ratio is in the metrics

Scenario Outline: Pacing without any 304
  Given <apps> apps, the interval <interval> and a simulated clock
  When each situation of the ADR-0005 table that is not marked bold runs for 5 hours
  Then the oldest age stays below 15 minutes and use stays at or below 50% of the limit

  Examples:
    | apps | interval |
    | 1    | 15 min   |
    | 5    | 15 min   |
    | 50   | 15 min   |
    | 100  | 15 min   |
    | 200  | 15 min   |
    | 1    | 5 min    |
    | 50   | 5 min    |
    | 100  | 5 min    |
    | 200  | 5 min    |

Scenario: The interval changes
  When the owner changes 15 to 5 minutes
  Then all due times are recalculated with the slot rule, and the apps do not fall due together

Scenario: The daily full pass
  Given a review that did not change an item's `updated_at`
  When 24 hours have passed
  Then the app's sync ignores its validators and the review is found

Scenario: The full pass finds what has no new date
  Given a review that did not change `updated_at`, and an open issue that was deleted on GitHub
  When the daily full pass has run
  Then the review is stored and the issue is gone from the inbox

Scenario: One broken repository
  Given one repository that always answers `500`
  Then no other app gets older than 15 minutes

Scenario: The age starts at the start of the sync
  Then `last_synced_at` is the database time at which the stored sync began
```

**UI states:** see R-036
**Notes:** Intervals: 5, 10 or 15 minutes. At 5 minutes with 200 apps and no 304, an app is synced about every 10.7 minutes; S6 shows the real age.

### R-032 — Outages, broken repositories and retries
**Trace:** FR-23, NFR-3, NFR-9 / J5 · S6 · Must · unit + simulation + integration

**Description:** The system shall pause while GitHub is out, fully or in part, keep failing repositories from delaying the others, and record every pause. While up to 10% of the visible apps (at least 1) are failing or recovering, no healthy app's age minus the pauses goes over 15 minutes. Beyond that, DevBoard does its best and shows the true age. The rules are item RF-1 of `openspec/changes/outage-and-lifecycle-rules/proposal.md`, which the user accepted on 2026-12-29.

**Words**
- **Outage-type failure:** a request that fails with a network error, a timeout or `5xx`, after its own retries. Everything else (for example `404`, `422` or a parse error) is an answer of GitHub.
- **Healthy:** the app is visible, has been synced at least once (`last_synced_at` is set) and has no failure in a row (`consecutive_failures` is 0).
- **Failing or recovering:** the app is visible and `consecutive_failures` is 1 or more. So it lasts from a failed sync that counts until the next successful sync (A-SP10, unconfirmed). "10%" means of all visible apps, rounded down, and at least 1 app (A-SP9, unconfirmed). An app that was never synced yet is neither.

**Rules**
1. **Test before a pause.** An outage-type failure of a sync request starts a test in two steps, without retries. Step 1: the same kind of request goes to 2 other healthy apps at the same time. Step 2, only if neither answers: it goes to 3 more, at the same time. The apps are chosen **at random** among the healthy apps, and none is asked twice in one test; if there are fewer, all are asked. The sync waits for the result. Failures of the same kind of request that arrive while such a test runs share it; an app that waits for the result itself is not asked. The choice is a function that gets its random numbers as a parameter: production passes a real source, tests pass a seeded one, so every test and simulation can be repeated exactly.
2. **What counts.** An answer to another kind of request says nothing about the one that failed. If one test request gets an answer, the breaker stays closed and the sync fails: this counts as one failure of the app. If none does, the breaker opens and all sync pauses. Syncs that a pause ends store nothing, count as no failure and no attempt, and stay due. If no test request gets an answer and one of them could not be sent, or the healthy apps cannot be read, the test has no result: nothing was learned about GitHub, so there is no pause, and the sync ends like one that a pause ends.
3. **Fewer than 3 healthy apps.** With no other healthy app, `GET /rate_limit` is the test. It also decides if there are only two healthy apps, the one that failed counted if it was healthy until then, and no test request gets an answer: an answer of `GET /rate_limit` then means no pause, and each app counts its own failures.
4. **While open.** The test repeats every 30 seconds, each time with up to 5 apps at once and a new random choice among all healthy apps, also the one whose request opened the breaker, if it is healthy. The 30 seconds start when a test has failed, so a test that ends with timeouts makes the time between two tests longer. The first answer closes the breaker, and the tick runs at once. If fewer than 3 healthy apps are left, an answer of `GET /rate_limit` closes it too, because these apps may be broken themselves. This does not apply to a pause that a request without a repository opened (rule 10). If all 50% of the budget are used during an outage, no test request can leave until GitHub's hour resets, so the pause lasts at least until then.
5. **Full or partial.** Each failed test also asks `GET /rate_limit`. If it answers, the pause is stored as `outage_partial`, otherwise as `outage`. A row can change from `outage` to `outage_partial`, never back. The row runs from the first failed attempt of the sync that opened the breaker to the first answer of a test. A failure that opens nothing leaves no row.
6. **A long partial outage.** Once a row of the kind `outage_partial` is 30 minutes old, every visible app is in the sync error state with the reason `github_unavailable`, until its next successful sync. This is not stored: it holds for every app whose `last_synced_at` is before that 30th minute. Sync still pauses, and the test goes on. `consecutive_failures` does not change, so the apps stay healthy for the test. An app that was never synced is in this state only while the pause lasts.
7. **Next attempt.** After failure 1, 2, 3 and 4 in a row: 1, 2, 4 and 8 minutes later, never later than the app's next slot, then once per slot (ADR-0004, unchanged). The attempts after failures 1 to 4 run like a webhook sync: queue `app-sync`, its own workers, the shared budget with the 47% cap. Without room there, the app waits for its slot and then runs as a normal scheduled sync. A successful sync sets the failure count to 0.
8. **Order of scheduled sync.** The app whose last attempt started longest ago goes first (`apps.last_attempt_at`, a new column), whether that attempt succeeded or failed. An app without a value goes first. A sync that found no room in the budget is no attempt: the value stays, and the app keeps its place.
9. **Budget of the tests.** Test requests use the shared budget with the 50% cap, and scheduled tokens if there is no room, like `installation-reconcile`. `GET /rate_limit` costs nothing.
10. **Requests without a repository** (installation, token, repository list): the same request is repeated once as the test. Only an answer to the same request ends the pause; an answer of `GET /rate_limit` does not. They never count as a failure of an app. If GitHub refuses the token of DevBoard with `401`, this does not count as a failure of an app either, whichever request it was.
11. **Background reads** (contributors, star history) and calls to npm and PyPI are not sync requests. They start no test and pause nothing. An open breaker pauses only sync, so they, the test requests and the revocation of a token go on. `installation-reconcile` also goes on, because it is the only job that can find the permissions correct again (R-003). A pause that GitHub asked for (`rate_limit`) still stops every request.

**Unchanged and only made clear:** a timeout is not in the ADR's list of failures that are retried inside a sync, so it is not retried. An app with 3 or more failures in a row gets no retries inside a sync.

**Acceptance criteria**
```gherkin
Scenario Outline: The age minus the stop
  Given <apps> healthy apps and a simulated clock, at the 5-minute and the 15-minute setting
  When GitHub has <outage> for 1 to 15 minutes and for 30 minutes, with `502` and with timeouts
  Then every healthy app's age minus the length of the outage stays at 15 minutes or less
  And every healthy app's age minus the recorded pauses stays at 15 minutes or less

  Examples:
    | apps | outage                           |
    | 1    | a full outage                    |
    | 2    | a full outage                    |
    | 5    | a full outage                    |
    | 10   | a full outage                    |
    | 50   | a full outage                    |
    | 100  | a full outage                    |
    | 200  | a full outage                    |
    | 5    | only the issues endpoint failing |
    | 10   | only the issues endpoint failing |
    | 50   | only the issues endpoint failing |
    | 100  | only the issues endpoint failing |
    | 200  | only the issues endpoint failing |

Scenario Outline: Up to 10% of the apps fail and then recover together
  Given <apps> apps, of which <failing> fail every sync for 60 minutes, with `502` and with timeouts, and a working GitHub
  When they all recover in the same moment
  Then no healthy app gets older than 15 minutes, while they fail and after they recover
  And each of the <failing> apps is synced again within 15 minutes after the repair, as long as the shared budget has room

  Examples:
    | apps | failing |
    | 5    | 1       |
    | 10   | 1       |
    | 50   | 5       |
    | 100  | 10      |
    | 200  | 20      |

Scenario Outline: Failing apps and an outage together
  Given 200 apps, of which 20 <when> and GitHub has a full or a partial outage of 1, 3 or 10 minutes
  Then every healthy app's age minus the recorded pauses stays at 15 minutes or less

  Examples:
    | when                                   |
    | failed for an hour before the outage   |
    | start to fail during the outage        |
    | recover together during the outage     |

Scenario: One type of request fails for every app
  Given 50 apps, and every issues request fails for 10 minutes while other requests work
  Then one `outage_partial` row covers the time from the first failed attempt to the first answer of a test
  And every app's age minus 10 minutes stays at 15 minutes or less, and no failure count changes while the breaker is open

Scenario: More than 10% of the apps fail
  Given 60 of 200 apps keep failing
  Then every app shows its true age, and the test report states the worst age without a limit

Scenario: The next attempt
  Given an app whose syncs keep failing while the breaker is closed
  Then it is tried again after 1, 2, 4 and 8 minutes, never later than its slot, and then once per slot
  And the attempts after failures 1 to 4 run in `app-sync` and use no scheduled token
  And without room in the shared budget it waits for its slot, and then runs as a normal scheduled sync
  And after each counted failure `consecutive_failures`, `last_error_code`, `last_attempt_at` and `next_sync_at` are stored, and `last_synced_at` does not change
  And a sync that a pause ends changes none of them

Scenario: Failing apps do not jump the queue
  Given a failing app tried 5 minutes ago with data from 3 hours ago, and a healthy app synced 11 minutes ago, both due
  Then the healthy app is synced first

Scenario: One good answer keeps the breaker closed
  Given an app's issues request fails after its retries
  When the test asks 2 other healthy apps at the same time, and one of them or one of the 3 asked next answers
  Then the breaker stays closed, no pause is recorded, and only then the failure counts for the app

Scenario: No good answer opens the breaker
  Given an app's issues request fails after its retries
  When no test request gets an answer
  Then all sync pauses, and no failure count changes, also not that of the app that started the test
  And the test repeats every 30 seconds, and after its first answer the tick runs at once

Scenario: No other healthy app
  Given one app whose issues request always fails, and `GET /rate_limit` answers
  Then no pause is recorded, and after 3 failed syncs the app is in the sync error state with a reason

Scenario: One failing and one healthy app
  Given 2 apps, of which one has a failure in a row, and the other does not answer the test
  When `GET /rate_limit` answers
  Then no pause is recorded, and the failure counts for the app

Scenario: Only two working apps
  Given 2 apps that were both healthy until now
  When one of them fails, the other does not answer the test, and `GET /rate_limit` answers
  Then no pause is recorded, and the failure counts for the app that failed
  And if the sync of the other one fails too, that one counts its own failure

Scenario: The test cannot be made
  Given an app's issues request fails after its retries
  When no test request gets an answer and one of them could not be sent
  Then no pause is recorded, no failure counts, and the other syncs go on

Scenario: Several apps fail at the same moment
  Given 3 apps whose issues requests fail while the first test runs
  Then one test decides for all 3

Scenario: An outage with the budget used up
  Given an open breaker and all 50% of the budget used
  Then no test request leaves until GitHub's hour resets, and the first answer after that ends the pause

Scenario: Too many permissions during a pause
  Given an open breaker and the status `excess_permissions`
  When the owner sets the permissions back to read-only and `installation-reconcile` runs
  Then the status is `connected`, a test request can leave again, and its first answer ends the pause

Scenario: GitHub refuses the token
  When GitHub answers the request for a token, or a request of a sync, with 401
  Then the sync stores nothing of what it read, and no app's failure count changes

Scenario: No room is no attempt
  Given an app whose sync found no room in the budget
  Then its `last_attempt_at` stays, and it keeps its place in the order

Scenario: Every app of a small instance is broken
  Given 3 apps that all start to fail, and `GET /rate_limit` answers
  When the pause has lasted 30 minutes
  Then all 3 apps are in the sync error state with the reason `github_unavailable`, and their true age shows
  And an app that works again is synced after the next test that reaches it

Scenario: Requests without a repository
  When the token request fails twice in a row with `503`
  Then the breaker opens and no app's failure count changes
  And an answer of `GET /rate_limit` does not close it, but the first answer to a token request does

Scenario: A background read fails
  When every star-history request answers `502`
  Then no test is sent, no pause is recorded, and sync keeps its schedule

Scenario: The budget of the test requests
  Given the shared budget has no room and the scheduled bucket holds tokens
  When a sync request fails
  Then the test requests are paid with scheduled tokens and total use stays at or below 50%

Scenario: The displayed age is the real one
  Given a 10-minute outage
  Then during and after it the displayed age equals the time since the start of the last stored sync, outage included

Scenario: A rate-limit pause
  Given GitHub answers with `retry-after: 600`
  Then a `rate_limit` pause of that length is recorded, and the age minus the pause stays at 15 minutes or less

Scenario: DevBoard's own budget is not a pause
  When work waits only because the 50% budget is used up
  Then no row is written to `sync_pauses` and the lateness counts

Scenario: Refresh during an outage
  When the owner refreshes one app while the breaker is open
  Then the refresh fails at once with `github_unavailable` and the text "GitHub isn't responding. DevBoard tries again by itself."

Scenario: Refresh as a way out
  Given an app with 5 failures in a row whose repository works again
  When the owner refreshes it
  Then it is synced without waiting for its slot, and its failure count is 0

Scenario: Random failures
  Given 5%, 10% and 30% of all requests fail at random for 3 hours with 50 and 200 apps
  Then every recorded pause was opened by a test without an answer and ends at the first answer
  And the displayed age of every app equals the time since the start of its last stored sync
  And the test report states, without a limit, the values of R-043: the G3 value, the share of checks it leaves out, and the strict value

Scenario Outline: The same apps, or others, fail again and again
  Given <apps> apps and a working GitHub, at the 5-minute, 10-minute and 15-minute setting
  When <group> of <failing> apps fails together for <fail> minutes and works for <work> minutes, <times> times in a row
  Then the true age of every healthy app stays at 15 minutes or less, without subtracting any pause
  And the test report states the number and the length of the pauses recorded although GitHub worked

  Examples:
    | apps | failing | group              | fail | work | times |
    | 200  | 20      | the same group     | 20   | 20   | 5     |
    | 200  | 20      | the same group     | 40   | 20   | 3     |
    | 200  | 20      | the same group     | 10   | 10   | 8     |
    | 200  | 20      | another group each | 20   | 20   | 5     |
    | 100  | 10      | the same group     | 20   | 20   | 5     |
    | 50   | 5       | the same group     | 20   | 20   | 5     |
    | 10   | 1       | the same app       | 20   | 20   | 5     |

Scenario: The choice of the test apps
  Given 200 apps, of which 20 have a failure in a row, 1 is hidden and 1 was never synced
  When the test chooses 5 apps with a seeded random source
  Then only healthy apps are chosen, never the app whose request failed, and the same seed gives the same choice
  And over 1,000 choices no healthy app is left out

Scenario: One app that is broken while GitHub is out
  Given one app whose issues request always fails, and a full outage of 5 minutes
  Then the pause ends at the first test after the outage in which `GET /rate_limit` answers
```

**UI states:** S6 shows waiting and failed apps (R-034, R-036)
**Notes:** Figures, and what they do not cover, are in the proposal, §3. Known limits:
- With 1 or 2 healthy apps, DevBoard cannot tell a partial outage from broken repositories. The apps then count as failing, and no pause is recorded.
- If all apps of a small instance are broken, it looks like a partial outage. The time is then left out of the G3 value, but the raw value still counts it.
- With 60 of 200 apps failing the worst value seen was 16 minutes, with 100 of 200 it was 20.
- With 200 apps, an average answer of GitHub slower than about 2.4 seconds can pass 15 minutes when a GitHub outage happens at the same time. Without an outage the limit is about 3 seconds. It is the limit of 4 workers (ADR-0004), with or without failing apps.
- If 30% of all requests fail at random with a `502`, healthy apps reached 17 minutes in the model, although fewer than 10% of the apps were failing at any moment.
- If the shared budget is used up, an app whose sync failed waits for its slot. It counts as failing until then and can reach about 25 minutes.
- Random failures can make most checks count as "more than 10% failing". The G3 value then says little (R-043).

### R-033 — One worker at a time, and every gap recorded
**Trace:** FR-23, NFR-10 / J5 · n/a · Must · integration (two workers)

**Description:** The system shall let exactly one worker work, enforced by a database lock, and record every gap between workers. This includes RF-3 (accepted by the user on 2026-12-29).

**Acceptance criteria**
```gherkin
Scenario: Two workers
  Given two workers start while work is waiting
  Then only the holder of the lock takes jobs, calls GitHub and writes the heartbeat
  And the other answers `/healthz` with 200 and `standby`

Scenario Outline: Taking over
  Given a holder and a standby
  When <event>
  Then exactly one worker continues, jobs left active are closed with `worker_stopped`, and no app is synced twice at the same time

  Examples:
    | event                                             |
    | the holder is killed with SIGKILL                 |
    | the holder's lock connection is ended             |
    | a rolling restart replaces the holder             |

Scenario: A rolling restart is recorded
  Given a rolling restart with a gap of 15 to 20 seconds
  When the new worker starts working
  Then one `worker_stop` row covers the time from the last heartbeat to the first new one

Scenario: One threshold
  Given the last heartbeat is more than 10 seconds old when a worker takes over
  Then a `worker_stop` is recorded
  And a gap of 10 seconds or less is not

Scenario: A standby cannot hide a stop
  Given the holder is dead and a standby is waiting
  Then `worker_state.seen_at` does not change until the standby holds the lock and has started

Scenario: No false stop
  Given the instance was unconfigured for a week
  When the owner finishes onboarding
  Then no `worker_stop` is recorded for that week

Scenario: Killed during a sync
  When the worker is killed in the middle of a sync and starts again
  Then the same app syncs on the next tick, and nothing but the running sync is lost

Scenario: A ten-minute stop
  Given 50 apps and a worker stopped for 10 minutes
  Then every app's age minus the stop stays at 15 minutes or less, and the displayed age includes the stop

Scenario: Killed during a pause
  Given an open `outage` or `outage_partial` row, and the worker is killed
  When a worker takes the lock 3 minutes later
  Then the row ends at the last heartbeat, and the breaker starts closed
  And an open `rate_limit` row stays open until the stored time at which GitHub allows the next request
```

**UI states:** n/a
**Notes:** The constant is `WORKER_STOP_THRESHOLD_SECONDS = 10`, one heartbeat interval (A-SP2, accepted with RF-3). A takeover waits 15 seconds for the predecessor, so every takeover is above it. "Killed during a pause" does not depend on RF-3: T-158 builds it in any case. Only the recording of stops and its threshold (T-039) do. The gap of 3 minutes in that scenario is also a `worker_stop`, with the threshold of RF-3 as well as with the 30 seconds of ADR-0004.

### R-034 — Refresh on demand
**Trace:** FR-24 / J5 · S6, S2, S3, S7 · Must · E2E + integration

**Description:** The owner shall be able to refresh one app or all apps and see progress and the result.

**Acceptance criteria**
```gherkin
Scenario: One app
  Given an app with 500 open issues and PRs
  When the owner uses "Refresh"
  Then the button is busy, the row says "Syncing…", and the sync ends in under 30 seconds
  And one toast, announced once, says "Synced owner/repo in 12 s"

Scenario: All apps
  Given 48 visible apps of which one fails
  When the owner uses "Refresh all"
  Then the start is announced as "Refreshing 48 apps" and the end as "Synced 48 apps in 22 s · 1 failed" with "View"
  And single results are not announced

Scenario: One app fails
  Then S6 shows the reason, for example "GitHub returned 404: repository access revoked", with "Retry", and the toast stays until it is closed

Scenario: Waiting for the budget
  Then the app shows "Paused to stay under 50% of GitHub's hourly limit. Resumes at 14:00." without a retry button, and it starts by itself

Scenario: Twice in a row
  When "Refresh all" is used while such a run is active
  Then the active run is returned and no second one starts

Scenario: An automatic sync runs
  Given a run with the trigger `scheduled` or `webhook` is running, and no other
  When the browser asks for `/v1/sync-status`
  Then `activeRun` is empty

Scenario: The owner starts a refresh meanwhile
  Given a run with the trigger `scheduled` is running
  When "Refresh all" is used
  Then `activeRun.kind` is `refresh_all`

Scenario: A failed sync names no number
  Given the last sync ended with a 502 of GitHub
  Then S3 shows that the last sync failed, with the reason "GitHub returned an error" and "Retry"

Scenario: A more urgent request
  Given a waiting job of an import with the priority 3
  When a manual refresh asks for the same app
  Then the one waiting job has the priority 10

Scenario: Nothing to refresh
  Given no visible app
  Then "Refresh all" is disabled and S6 says "No apps to sync" and "Import repositories, or unhide an app, to start syncing."
```

**UI states:** default · syncing · success · error · deferred · empty
**Notes:** The API shows only runs that the owner started. The empty state of S6 follows `ux-spec.md` §6. Progress is polled every 2 seconds. Under a rate-limit pause a manual refresh waits; in an outage it fails at once (R-032).

### R-035 — Webhooks speed up sync
**Trace:** FR-25 / J5 · S5 · Should · integration

**Description:** The system shall accept signed GitHub webhooks, resync only the affected app, and act once per delivery.

**Acceptance criteria**
```gherkin
Scenario: A signed delivery
  Given a signed `issues` delivery for a visible app
  Then the answer is 202 and the app is synced within 60 seconds
  And no other app is synced

Scenario Outline: A refused delivery
  When a delivery is <problem>
  Then the answer is <status>, nothing is queued, and a security event is logged without payload

  Examples:
    | problem                                  | status |
    | unsigned                                 | 401    |
    | signed with another secret               | 401    |
    | changed by one byte after signing        | 401    |
    | larger than 5 MB                         | 413    |

Scenario: A repeated delivery
  When the same delivery ID arrives twice
  Then the second gets 202 and does nothing

Scenario: No secret is configured
  Then the route answers 404, and scheduled sync still meets R-031

Scenario: Hidden, purged or unknown repository
  Then the delivery gets 202 and nothing is synced

Scenario: Access changes
  When an `installation_repositories` or `installation` delivery arrives
  Then a reconcile is queued, and the delivery itself deletes nothing

Scenario: A burst
  Given 50 deliveries for one app during a running sync
  Then at most one more sync follows
```

**UI states:** S5: receiving · not configured (R-045)
**Notes:** Events: `repository`, `push`, `release`, `issues`, `issue_comment`, `pull_request`, `pull_request_review`; `installation` and `installation_repositories` arrive without a subscription. The signature is checked over the raw body in constant time before parsing. Limit: 600 per minute. Security requirement: SR-6.

### R-036 — Freshness is always visible and true
**Trace:** FR-26, NFR-9, NFR-11 / J5 · app shell, S2, S3, S4, S6 · Must · unit + component + E2E

**Description:** The system shall show the true age of the data globally and per app, warn above 30 minutes, and show the sync error state with a reason and a retry.

**Acceptance criteria**
```gherkin
Scenario Outline: States
  Given data that is <state>
  Then the indicator shows <text> with <icon>

  Examples:
    | state                                 | text                 | icon         |
    | 4 minutes old                         | Synced 4 min ago     | circle-check |
    | exactly 30 minutes old                | Synced 30 min ago    | circle-check |
    | 42 minutes old                        | 42 min old           | clock-alert  |
    | being synced                          | Syncing…             | refresh-cw   |
    | in the sync error state               | Sync failed          | circle-x     |
    | never synced                          | Not synced yet       | circle-minus |

Scenario: The sync error state
  Given an app with 2 failures in a row
  Then it is not in the sync error state
  When a third sync fails, or one sync fails with an access error
  Then S2, S3, S4 and S6 show it, and S6 gives the reason and "Retry"

Scenario Outline: What is an access error
  Given an app without a failure in a row
  When its sync gets <answer>
  Then it is in the sync error state <when>

  Examples:
    | answer                                                | when             |
    | 404 for the repository                                | at once          |
    | 403 for the repository                                | after 3 in a row |
    | 404 for something else in the repository              | after 3 in a row |
    | another repository that has the name of the app now   | after 3 in a row |

Scenario: A new app during a long partial outage
  Given an app that was never synced, and a partial outage of more than 30 minutes
  Then it is in the sync error state while the pause lasts, and not after its end

Scenario: The global age
  Then the top bar uses the oldest visible app

Scenario: Stale banner
  Given data older than 30 minutes
  Then S2, S3 and S4 show "Data is 42 min old because syncing is behind. Showing cached data." with "Refresh all" and "Sync details"
  And no cause such as "GitHub is down" is claimed

Scenario: The browser clock is wrong
  Given a browser clock that is 3 hours off
  Then the shown age is still right, because it uses `meta.serverTime`

Scenario: The worker is stopped
  Then the shown age keeps growing without a reload

Scenario: The absolute date on S3
  Then the header reads "Synced 3 min ago · 23 Dec 2026, 13:02 GMT+7": the indicator, and beside it the date as plain text in a `time` element

Scenario: The status cannot be read
  Then the indicator says "Sync status unavailable" with the icon `circle-question-mark` and still opens S6
```

**UI states:** fresh · syncing · stale · error · unavailable
**Notes:** Design gate, finding 2: the page prints the date with the shared `DateTimeText` helper, and `FreshnessIndicator` keeps its approved API (A-SP4, unconfirmed). A partial outage of 30 minutes also leads to the sync error state (R-032, rule 6). An access error is only a `404` for the repository itself (`GET /repos/{owner}/{repo}`). A date in the future shows as "just now". Relative texts update every 60 seconds without an announcement.

### R-037 — Rate-limit budget and backoff
**Trace:** FR-27, NFR-3 / J5 · S5, S6 · Must · unit + integration + simulation

**Description:** The system shall never use more than 50% of GitHub's hourly primary limit, protect the share of scheduled sync, and stay silent after a rate-limit answer until GitHub allows the next request.

**Acceptance criteria**
```gherkin
Scenario: The cap
  Given 200 apps, no 304, 120 webhooks a minute and "Refresh all" every 5 minutes
  Then the use of each limit never passes 50%, and scheduled sync keeps its pace

Scenario: Work waits
  Given a simulated budget without room
  When a manual refresh is started
  Then it waits, a reason and an expected time are stored, and it runs when there is room

Scenario: Secondary limit
  When GitHub answers with a secondary limit and `retry-after: 120`
  Then no request leaves for 120 seconds, also after a restart of the worker, and a `rate_limit_hit` event is stored

Scenario: No time is given
  Then the wait is 60 seconds and doubles each time

Scenario: Another count at GitHub
  Given GitHub's header shows more use than DevBoard counted
  Then the larger number is kept

Scenario: Two jobs at the edge
  Given room for exactly one request
  When two jobs ask at the same time
  Then only one request leaves

Scenario: A 304 is free
  Then the reserved request and its token are given back
```

**UI states:** see R-045
**Notes:** Shares and reserve follow ADR-0005: 36% scheduled, 5% star history, the rest shared. Security requirement: SR-20.

### R-038 — Sign out
**Trace:** FR-28, NFR-6 / J1 · owner menu, S5, S7 · Must · integration + E2E

**Description:** The owner shall be able to sign out, which ends the session on the server.

**Acceptance criteria**
```gherkin
Scenario: Sign out
  When the owner signs out
  Then the session row is deleted, the cookie is cleared and S0 shows
  And a request with the old cookie gets 401

Scenario Outline: Expiry
  Given a session that <age>
  Then the next request gets 401, or a redirect to S0 for a page

  Examples:
    | age                              |
    | was not used for 7 days          |
    | is 30 days old and in daily use  |

Scenario: The sign-out request fails
  Then the owner stays signed in and a toast offers "Retry"
```

**UI states:** default · pending · error
**Notes:** The last use is saved at most once an hour, so a session can end up to 1 hour early, never late (ADR-0003).

### R-039 — Delete all data
**Trace:** FR-28, NFR-2, NFR-8 / J1 · S5, S0 · Must · integration + E2E + full-size

**Description:** The owner shall be able to delete all data in one all-or-nothing step, with a visible progress state and typed confirmation.

**Acceptance criteria**
```gherkin
Scenario: Delete everything
  When the owner types their login and confirms
  Then the dialog is locked and shows "Deleting…" until the answer arrives
  And afterwards no application table and no job holds a row, except the one reset row of `instance_state`
  And the browser is on S0 with "All DevBoard data was deleted. To disconnect fully, uninstall the GitHub App in your GitHub settings." and "Open GitHub App settings (opens GitHub)", with focus on the notice

Scenario: Wrong confirmation
  Then the button stays disabled in the UI, and a direct request gets 422 and deletes nothing

Scenario: A failure halfway
  When the deletion fails before the commit
  Then every row is still there and the owner is still signed in
  And the dialog says "Deletion didn't finish. Nothing was deleted, and you're still signed in." with "Try again", and keeps the typed text

Scenario: The deadline uses the wall clock of the database
  Given the deletion waits for a lock until after its deadline
  When it gets the lock
  Then it checks the deadline with `clock_timestamp()`, is refused, and nothing is deleted
  And a test that replaces it with `now()` fails

Scenario: The page was open for a long time
  Given a `deletionId` that is older than 30 seconds, or more than 5 seconds in the future
  Then the answer is 422 with `deletion_id_expired`, nothing is deleted, and the UI repeats with a new ID

Scenario Outline: Nothing writes data back
  Given <work> is running
  When the deletion commits
  Then what the work wrote before is deleted, what it writes later is discarded, and the tables stay empty
  And neither of the two ends with a deadlock

  Examples:
    | work                       |
    | a sync                     |
    | an installation reconcile  |
    | an import                  |
    | a webhook delivery         |
    | a sign-in that already has the lock on `instance_state` |
    | a usage event              |
    | a change of the interval   |
    | a refresh                  |
    | the heartbeat              |

Scenario: A full instance
  Given 200 apps, 1,008,000 rows in `usage_events` and in `sync_run_items`, on the reference host
  Then the deletion succeeds within 30 seconds
  And if it takes more than 15 seconds, the `TRUNCATE` variant of ADR-0007 is used and the same tests pass with it

Scenario: The worker forgets its token
  Then within one tick the worker drops the installation token from its memory and revokes it at GitHub

Scenario: The token during a pause
  Given GitHub has asked for a pause because of its rate limit
  When everything is deleted
  Then within one tick the token is gone from the memory of the worker, and no request leaves
  And it is not revoked: it is read-only and ends by itself within an hour

Scenario: A sign-in that finishes after the deletion
  Given the owner's sign-in waits for the lock on `instance_state` while the deletion runs
  When the deletion commits
  Then the sign-in gets a new session, the status is `onboarding`, and no app, exclusion or setting from before is back

Scenario: A writer comes while a deletion waits
  Given a writer holds the lock and "Delete all data" waits for it
  When another writer comes
  Then it waits, sees the new generation afterwards and writes nothing

Scenario: The writer that is ahead changes the row itself
  Given an import or a first sign-in holds the lock and a deletion waits
  When it changes `instance_state`
  Then it does not wait for the deletion, and both end without a deadlock

Scenario: The deletion gives up
  When its time is over while it waits
  Then nothing is deleted, and the waiting writers go on at once

Scenario: A job fails during the deletion
  Then no job row is left after the commit

Scenario: Job rows keep coming back
  Given a row is left after the 10th pass
  Then nothing is deleted, and the answer is 503 with `rolled_back`
```

**UI states:** default · confirm disabled · pending · error · unknown result (R-040) · success
**Notes:** Exempt from the 500 ms write limit (confirmed). The 30 seconds are a design value (A-AR8). `clock_timestamp()` is RF-4 (architecture gate, finding 4). A deletion locks the table `instance_state` before its row, so new writers queue behind it (DG-6). A-UX11 is unconfirmed. A sign-in that gets the lock after the deletion is a new sign-in (ADR-0007). Every writer and its lock is in `specs/plan.md` §4.2. Security requirements: SR-15, SR-21.

### R-040 — The result of "Delete all data" is unknown
**Trace:** FR-28, NFR-2 / J1 · S5, S0 · Must · component + integration

**Description:** When the answer to the deletion is lost, the UI shall read the deletion result until it is final. It shall never claim a result it does not know.

**Acceptance criteria**
```gherkin
Scenario: Checking
  When the deletion ends with a lost connection, no answer for 45 seconds, or 503 with `result_unknown`
  Then the dialog stays locked and says "Checking whether it finished… This can take up to a minute."
  And the result is read every 5 seconds

Scenario Outline: Answers
  When the result is <answer>
  Then the UI <reaction>

  Examples:
    | answer           | reaction                                                                                  |
    | `completed`      | goes to S0 with the normal notice                                                         |
    | `running`        | keeps checking, and says neither that data was deleted nor that nothing was deleted       |
    | `not_completed`  | shows "Deletion didn't finish. Nothing was deleted, and you're still signed in."          |

Scenario: A deletion that has already failed can read "running"
  Given the deletion was rolled back and its answer was lost
  When the result is read before the deadline
  Then it is `running` for up to 30 seconds after the start, and the UI keeps the checking text
  And after the deadline it is `not_completed`

Scenario: Still unknown after 60 seconds
  Then the dialog says "We couldn't confirm whether the deletion finished. Check your connection." with "Check again"

Scenario: `not_completed` is final
  Given `not_completed` was returned
  Then that deletion can no longer commit, also behind a writer that held the lock for 9 seconds and after a late request

Scenario: The result is asked for while the deletion waits
  Then the answer is `running` after 1 second, and after the deadline `not_completed`

Scenario: The session has ended
  When a check gets 401 from another endpoint
  Then this is not taken as proof of the deletion

Scenario: Without a session
  When anyone reads the result with an unknown ID
  Then the answer is one of the three words and nothing else

Scenario: Many readers
  When more than 2 reads wait at once, or one address reads more than 20 times a minute
  Then further reads get 429 and the rest of the app still answers

Scenario: The tab was closed
  When the owner comes back later
  Then the sign-in page of an empty instance, or the unchanged data, shows the result
```

**UI states:** checking · unconfirmed · resolved
**Notes:** Architecture §8, constraint 10. The status read compares with `clock_timestamp()` too. Texts and the 60 seconds are A-SP6, unconfirmed.

### R-041 — Light, dark and system theme
**Trace:** FR-29, NFR-4 / J2 · app shell, S5, S7 · Should · E2E + visual

**Description:** The owner shall be able to choose light, dark or system, and the choice is remembered.

**Acceptance criteria**
```gherkin
Scenario: Switching
  When the owner chooses Dark
  Then the theme changes without a reload and stays after a reload, without a flash of the other theme

Scenario: System
  Given the choice "System"
  When the operating system changes to dark
  Then DevBoard follows

Scenario: Contrast
  Then every pair in the design system meets its ratio in both themes

Scenario: An invalid cookie
  Given a theme cookie with an unknown value
  Then "System" is used
```

**UI states:** light · dark · system

### R-042 — Usage events, daily totals and retention
**Trace:** FR-30, NFR-8 / J1, J2, J4, J5 · n/a · Should · integration

**Description:** The system shall store the nine usage events locally and add up high-volume events per day before it deletes them. This includes RF-2 (accepted by the user on 2026-12-29).

| Event | Stored by | Fields | Producer task |
|---|---|---|---|
| `session_started` | `web`, sign-in | none | T-029 |
| `github_connected` | `worker`, first accepted installation | none | T-058 |
| `import_completed` | `worker` | `repo_count`, `failed_count`, `duration_ms` | T-054 |
| `overview_viewed` | browser through `POST /v1/usage-events` | `app_count`, `render_ms` | T-073 |
| `sync_completed` | `worker` | `app_id`, `trigger`, `duration_ms` | T-053 |
| `sync_failed` | `worker` | `app_id`, `trigger`, `duration_ms`, `reason` (fixed code) | T-053 |
| `inbox_item_opened` | browser through `POST /v1/usage-events` | `app_id`, `kind` | T-095 |
| `rate_limit_sampled` | `worker` | `resource`, `remaining`, `limit` | T-047 |
| `rate_limit_hit` | `worker` | `resource`, `kind` | T-045 |

**Acceptance criteria**
```gherkin
Scenario: Events of a full run
  When the E2E journeys J1 to J5 run
  Then each of the nine events is stored at least once with exactly the fields above

Scenario: The end of an import
  When the last item of an import run ends, and another item ends at the same moment
  Then exactly one `import_completed` event is stored, and a refresh stores none

Scenario: Free text is refused
  When an event has an unknown field or a text that is not a fixed code
  Then it is refused, and the user's action still succeeds

Scenario: Freshness rows do not hide a missing total
  Given yesterday already has `freshness_checks` and `freshness_passed` rows in `usage_daily_stats`
  And yesterday has raw sync events and no `totals_done` row
  When `maintenance` runs
  Then completed and failed syncs per trigger and the peak budget share of yesterday are written
  And `totals_done` is written for yesterday in the same transaction

Scenario: Raw events are never deleted before their totals exist
  Given a day that is 15 days old without a `totals_done` row, because its totals failed
  When `maintenance` runs
  Then the raw events of that day are still there until its totals are written

Scenario: Several days were missed
  Given the worker was down for 3 nights
  When `maintenance` runs at worker start
  Then all 3 days get their totals, and running it again changes nothing

Scenario: A day without events
  Then it gets totals of 0 and `totals_done`

Scenario: Retention
  Then raw high-volume events older than 14 days with totals are gone, and manual refreshes, low-volume events and totals stay for 13 months

Scenario: No record of the last 14 days
  Given no usage event and no daily total exists for the 14 UTC days before today, because the worker did not run for more than 14 days or the clock is wrong
  When `maintenance` runs
  Then it adds up no day and deletes no old data, but removes expired sign-ins
  And once DevBoard has recorded something again, the next run adds up and deletes as usual
```

**UI states:** n/a — no UI by design
**Notes:** "Done" is decided by the metric row `totals_done` of a day, never by the presence of other rows. Retention periods are A-AR7, unconfirmed. The guard of 14 days helps for one night only: if the clock is far ahead, the second night can delete old data. The totals of each night count as records, so an idle instance whose worker runs goes on cleaning up.

### R-043 — Metrics by query, and no data leaves the instance
**Trace:** FR-30, NFR-7, NFR-8 / J1–J5 · n/a · Should · integration + E2E capture

**Description:** The README shall document one SQL query per metric of PRD §6, and a network capture shall prove which hosts are contacted.

**Acceptance criteria**
```gherkin
Scenario Outline: Each query gives the value of the fixture
  Given fixture data with known results
  When the documented query for <metric> runs
  Then it returns the expected value

  Examples:
    | metric                       |
    | Activation                   |
    | Overview performance         |
    | Data freshness               |
    | On-demand refresh speed      |
    | Maintainer responsiveness    |
    | Habit                        |
    | Rate-limit health            |
    | Sync reliability             |

Scenario: Freshness with its exclusions
  Given pauses of the kinds `worker_stop`, `rate_limit`, `outage` and `outage_partial`, some overlapping and one still open
  When a tick makes its check
  Then an app passes if its age minus the covered time is at most 15 minutes, and overlaps count once
  And `freshness_checks` counts every check, `freshness_passed` those in which every visible app passes, and `freshness_passed_raw` those in which every visible app passes without any exclusion

Scenario: Lateness from DevBoard's own budget
  Given an app that is late only because the 50% budget is used up
  Then the check fails

Scenario: Network capture of the server
  Given containers without a route to the internet and an E2E run of J1 to J5
  Then `web` and `worker` connect only to the stand-ins of `api.github.com`, `github.com`, `registry.npmjs.org` and `pypi.org`
  And `github.com` is contacted only by `web` for the token exchange
  And no DNS query asks for another name

Scenario: Network capture of the browser
  Then the browser loads resources only from the instance and `avatars.githubusercontent.com`
  And pages the owner opens, such as GitHub's sign-in page, are not counted

Scenario: An unexpected host
  When server code tries another host
  Then the request is refused before a connection is opened, and the capture test fails if one is made

Scenario Outline: Checks while apps are failing
  Given 200 visible apps, of which <failing> are failing or recovering and 40 minutes old, and all healthy apps are fresh
  When a tick makes its check
  Then the check <counted> in `freshness_checks_in_limit` and `freshness_healthy_passed`
  And `freshness_checks` grows by 1, and `freshness_passed` does not

  Examples:
    | failing | counted        |
    | 20      | counts         |
    | 21      | does not count |

Scenario: No hidden lateness
  When the documented query for "Data freshness" runs
  Then it returns side by side: the G3 value (`freshness_healthy_passed` / `freshness_checks_in_limit`), the share of checks the G3 value leaves out, the strict value (`freshness_passed` / `freshness_checks`), the raw value (`freshness_passed_raw` / `freshness_checks`), and the minutes of each kind of pause
```

**UI states:** n/a
**Notes:** G3 and PRD §6 ask for the G3 value only. The strict and the raw value are the two values of architecture §6, unchanged, so nothing that the approved architecture measured is lost. A-SP9, A-SP10 and A-SP11 are unconfirmed; if the user changes them, only the G3 value changes.

### R-044 — App shell, command palette, shortcuts and error pages
**Trace:** FR-8, FR-4, FR-10, NFR-4 / J1–J5 · app shell, S7, S8 · Must · E2E + component

**Description:** The system shall provide the navigation, the command palette, the shortcuts and the recovery pages of the UX specification.

**Acceptance criteria**
```gherkin
Scenario Outline: Navigation by width
  Then at <width> the primary navigation is <navigation>, and only one "Primary" landmark exists

  Examples:
    | width | navigation                                  |
    | 320   | the bottom tab bar                          |
    | 768   | the 48 px rail that opens a sheet           |
    | 1024  | the 240 px sidebar                          |

Scenario: Command palette
  When the owner presses Ctrl K or ⌘K and types part of an app name
  Then the app is listed, Enter opens it, Esc closes the palette and returns focus

Scenario: App search is not available
  Then the palette shows the groups "Go to" and "Actions" with "App search unavailable"

Scenario: Shortcuts
  Then `/`, `g o`, `g i`, `g s`, `r` and `?` work outside text fields, and not at all when they are switched off
  And ⌘B or Ctrl B shows or hides the navigation, and is in the list of shortcuts
  And the list of shortcuts is still in the owner menu and the palette

Scenario Outline: Error pages
  When the owner opens <address>
  Then the page heading is <heading>, it has focus, and a way on is offered

  Examples:
    | address                       | heading                              |
    | an unknown page               | Page not found                       |
    | an app that does not exist    | This app isn't in your portfolio     |
    | a hidden app                  | owner/repo is hidden                 |
    | a page that throws an error   | Something went wrong                 |

Scenario: An error page tells nothing internal
  Then it shows a reference ID and no message, stack or token

Scenario: The reference is in the log
  Given a page that fails on the server in a production build
  Then the reference on the page is a number, and exactly this number is in the log of `web`, without the message of the error
```

**UI states:** default · loading · empty (no result) · error
**Notes:** An error that starts in the browser has no reference, so the page then shows none.

### R-045 — Settings for sync and appearance
**Trace:** FR-23, FR-25, FR-27, FR-29 / J5, J2 · S5 · Must · E2E + component

**Description:** The owner shall be able to set the interval and the density, and see the budget and the state of the webhooks.

**Acceptance criteria**
```gherkin
Scenario: Interval
  When the owner chooses 5, 10 or 15 minutes
  Then it is saved at once and the schedule uses it

Scenario: Refused values
  When a request sends 1, 60 or "abc"
  Then the answer is 422 and the interval does not change

Scenario: Saving fails
  Then the old value is back, and a message says "Couldn't save the sync interval." with "Retry"

Scenario: Budget
  Given REST at 25% of 6,500 and GraphQL at 10%
  Then the meter shows the higher one with its real limit: "1,625 of 6,500 requests used this hour (25%). DevBoard stops at 50%. Resets at 14:00."

Scenario Outline: Budget states
  Given <use>
  Then the meter shows <text>

  Examples:
    | use                    | text                                                                                                             |
    | 40% or more            | "Near the 50% cap. Syncs may be delayed."                                                                        |
    | 50%                    | "Paused to stay under 50% of GitHub's hourly limit. Resumes at 14:00."                                           |
    | no reading available   | "Budget unavailable. GitHub didn't return a rate limit. Syncing continues with the last known budget."          |

Scenario: Webhooks are arriving
  Given the last delivery was 2 minutes ago
  Then the section says "Receiving webhooks — last delivery 2 min ago · 23 Dec 2026, 13:03 GMT+7", with the absolute date as visible text

Scenario: Webhooks are not configured
  Then it says "Webhooks not configured. Scheduled sync normally keeps data fresh within 15 minutes." with "Setup guide"

Scenario: Configured but nothing has arrived
  Then it says "Waiting for the first webhook delivery." with "Setup guide"

Scenario: Density
  When the owner chooses "Comfortable"
  Then overview rows are at least 56 px high, also after a reload
```

**UI states:** default · loading · error · partial (near the cap, paused) · empty (webhooks not configured)
**Notes:** Architecture §8, constraints 2 and 4. Design gate, finding 2: the webhook date is visible text (A-SP4, unconfirmed). Purge, hide and account actions are R-007, R-008, R-038 and R-039.

### R-046 — Sign out everywhere
**Trace:** FR-28, NFR-6 / J1 · S5, S0 · Must · integration + component + E2E

**Description:** The owner shall be able to end every DevBoard session with one button in Settings › Account, including the session in use, for example after losing a laptop.

**Rules**
1. `DELETE /api/v1/sessions` deletes every row of `sessions` in one transaction, clears the session cookie and answers `204` with `Clear-Site-Data: "cache"`, like "Sign out". The header leaves cookies and storage alone, so the notice cookie and the theme stay. The header reaches only the browser in use. The deletion takes effect at the next request of every browser, because each request looks up its session.
2. With the `204`, the server sets a notice cookie: `HttpOnly`, 60 seconds, without personal data. S0 shows the notice only if this cookie and `?signedOut=all` are both there. So a link or a reload cannot claim something that did not happen.
3. The action asks for no confirmation, because nothing is deleted and the owner can sign in again (A-SP12, unconfirmed).
4. **A sign-in at the same moment.** Both take the lock on the row of `instance_state`: the sign-in `FOR KEY SHARE` (ADR-0007), "Sign out everywhere" `FOR UPDATE`. It locks the table first, so later sign-ins queue behind it. The order of the lock decides, not a clock. A sign-in that has the lock first is finished first, and its session ends too. A sign-in that gets the lock later is a new sign-in, and its session stays, even if it began at GitHub before. After 5 seconds without the lock the answer is `500` and no session has ended.

**Acceptance criteria**
```gherkin
Scenario: Two browsers
  Given the owner is signed in with browser A and browser B
  When the owner presses "Sign out everywhere" in A
  Then A lands on S0 with "You're signed out everywhere. Every DevBoard session has ended." and the focus is on that notice
  And the next request of B gets 401, or a redirect to S0 for a page
  And both old cookies are refused from then on

Scenario: Signing in again
  Given every session was ended
  When the owner signs in with GitHub in A
  Then A has a new session and B is still signed out

Scenario Outline: Only the owner, only from DevBoard
  When the request comes <how>
  Then the answer is <status>, and no session ends

  Examples:
    | how                              | status |
    | without a valid session          | 401    |
    | from another site                | 403    |
    | without the headers of the check | 403    |

Scenario: While it runs
  Then the button shows "Signing out…" and "Sign out" is disabled

Scenario: The server fails
  Given the database refuses the deletion
  Then the answer is 500 and every session still works
  And an alert in the Account card says "Couldn't confirm that every session ended. Other devices may still be signed in." with "Try again", and has the focus

Scenario: The answer is lost
  Given every session was ended, but the answer did not reach the browser and the alert shows
  When the owner presses "Try again"
  Then the server answers 401 and the owner lands on S0 without the notice "signed out everywhere"
  And no text claims that other devices are signed out or still signed in

Scenario: The notice cannot be faked
  When someone opens `/sign-in?signedOut=all` without the notice cookie
  Then S0 shows no notice

Scenario: The security log
  Then one sign-out event with the scope `all` is recorded, without personal data

Scenario Outline: A sign-in at the same moment
  Given a sign-in from another browser that writes its session while "Sign out everywhere" runs
  When <first> gets the lock first
  Then the session of the other browser <result>, and all sessions from before have ended

  Examples:
    | first                 | result                   |
    | the sign-in           | has ended too            |
    | "Sign out everywhere" | works, as a new sign-in  |

Scenario: Writers overlap without a gap
  Given three writers that take turns, so that at least one always holds the lock
  When "Sign out everywhere" starts
  Then it gets the lock as soon as the writers before it have ended, and no session is left
  And no writer that came later got the lock before it

Scenario: The browser cache
  Then the answer 204 carries `Clear-Site-Data: "cache"`, and the theme and the notice cookie are still there
```

**UI states:** default · pending · error
**Notes:** Decided by the user on 2026-12-24. Someone who still has a signed-in GitHub session on the lost device can sign in to DevBoard again. The operating guide says so and names GitHub's own page for ending sessions (T-133).

## Non-functional requirements
"SR-n" are the security requirements of `docs/architecture/threat-model.md` §4. The scenarios below the table are the acceptance criteria.

| ID | Requirement | Measure | Verification |
|---|---|---|---|
| NR-001 | Accessibility, WCAG 2.2 AA on S0–S8 in both themes (NFR-4) | axe 0 serious/critical; Lighthouse accessibility ≥ 95; 0 covered focus stops | CI: axe and focus test. QA: keyboard, screen reader, zoom (T-137) |
| NR-002 | Web vitals on S2, S3 and S4, mobile profile (NFR-1) | LCP < 2.5 s, INP < 200 ms, CLS < 0.1, FCP < 1.5 s, TBT < 200 ms, Lighthouse performance ≥ 90 | Lighthouse CI; Playwright for INP and CLS |
| NR-003 | Bundle size, gzipped (NFR-1) | App screens JS < 300 KB, CSS < 50 KB; sign-in JS < 150 KB, CSS < 30 KB | `size-limit` in CI |
| NR-004 | Data and API speed (NFR-2) | Overview p75 < 2 s with 50 apps, usable at 200; reads p95 < 300 ms; writes p95 < 500 ms except "Delete all data"; no N+1; page limits enforced; lists over 100 rows virtualised | k6 with 200 apps; query-count tests |
| NR-005 | Sync speed and budget (NFR-3) | Import of 100 in < 2 min; refresh < 30 s p95; R-031, R-032 and R-037 hold; every outbound call has a timeout | Load, pacing, stop and soak tests |
| NR-006 | ASVS 5.0.0 Level 2 (NFR-5) | Every applicable Level 1 and 2 requirement passed or listed with a reason; no open critical or high finding | `specs/security/asvs-l2.md`, T-135, QA |
| NR-007 | GitHub credentials (NFR-6, SR-7) | App key sealed with AES-256-GCM and only in `worker`; no token in any table; only read permissions | Integration tests; table scan |
| NR-008 | Sessions, authorisation, CSRF (NFR-6, SR-1 to SR-4) | Every route protected or on the public list; cookie flags; 256-bit token stored as SHA-256 | Route inventory; integration tests |
| NR-009 | Rate and body limits (NFR-6, SR-5) | Limits of architecture §8; 64 KB bodies, 5 MB webhooks, 10 s for the body of a webhook and for every body at the reference proxy | Integration tests |
| NR-010 | Untrusted content (NFR-7, SR-9, SR-11, SR-13) | 0 scripts run from the XSS set; 1 MB limit; 5 s per parse | Fixture tests; E2E |
| NR-011 | CSP, headers, `Host` check and TLS at the proxy (NFR-7, NFR-8, SR-10, SR-16, SR-19) | Headers of ADR-0006 on every page; foreign `Host` gives 421; the proxy refuses anything below TLS 1.2 | Header tests; Compose test of the proxy; E2E fails on a CSP violation |
| NR-012 | Outbound hosts (NFR-7, SR-12) | Only the four hosts; `github.com` only for sign-in | Unit tests; network capture |
| NR-013 | Privacy and complete deletion (NFR-8, SR-15) | 0 hits of a marker name in every table of every schema after a purge or deletion | Leak test |
| NR-014 | Clean logs (NFR-6, NFR-8, SR-8) | 0 hits of marker secrets, names, paths and queries in the logs of every container | Log test, including Caddy |
| NR-015 | Availability on cached data (NFR-9) | Pages answer while GitHub and `worker` are down; design for 99.5% a month | Outage test; uptime is measured after deployment |
| NR-016 | Idempotent sync and safe restarts (NFR-10) | A repeated sync gives the same rows; no loss beyond running jobs | Integration tests |
| NR-017 | Versioned, reversible migrations (NFR-10) | up, down, up gives the same schema | CI job |
| NR-018 | Language and dates (NFR-11) | All strings in `messages/en.json`, except the fixed words in stored HTML, which are in `platform/markdown`; `lang="en"`; UTF-8 kept | Unit tests; lint rule |
| NR-019 | Browsers and widths (NFR-12) | Latest 2 versions of Chrome, Firefox, Safari and Edge; 320 to 1440 px and up without overflow | Playwright on three engines; T-137 for real Safari and Edge |
| NR-020 | One-command start and operations (NFR-13, SR-19) | `docker compose up` on a clean machine reaches `/readyz`; configuration checked at start; health, metrics, JSON logs | Clean-machine test in CI |
| NR-021 | Maintainability and supply chain (NFR-14, SR-17) | Diff coverage ≥ 80% for lines and for branches; 100% for critical code (constitution §3); E2E for J1–J5; Actions pinned to SHAs; 0 open critical or high at release | CI |
| NR-022 | Backup, restore and host protection (NFR-8, NFR-10, SR-15, SR-16) | Restore within 1 hour; loss of at most 24 hours; later purges repeated before `worker` starts | Restore test; deployment checklist |
| NR-023 | Security events and alerts (NFR-13, SR-18) | Every event of architecture §8 logged with time, actor, action and result; alert rules valid | Log tests; rule check |
| NR-024 | Database access (NFR-5, NFR-8, SR-14, SR-16) | Runtime role has data rights only; no raw SQL strings; no public port; every connection to PostgreSQL uses TLS 1.2 or higher with a checked certificate | Integration test; lint rule; Compose tests |
| NR-025 | Design system only (NFR-4, NFR-12) | 0 raw colours, sizes or shadows in components; screenshots match in both themes | Token lint; visual regression |

### NFR acceptance criteria
```gherkin
# NR-001 (NFR-4)
Scenario: Automated scan
  Given S0 to S8 with every designed state fixture, in light and dark
  Then axe reports 0 serious and 0 critical violations
Scenario: Keyboard only
  Then J1 to J5 can be completed without a pointer, and focus is always visible
Scenario: Focus is never covered
  Given S2 with 120 apps, S3 and S5 at 320, 768, 1023, 1024, 1439 and 1440 px, in both densities, and S2 with a toast
  When Tab and Shift+Tab go through the page
  Then no part of a focused element or its outline is under a bar, a toast or the edge of the viewport
Scenario: Reduced motion, zoom and text spacing
  Given `prefers-reduced-motion`, 400% zoom or the text spacing of WCAG 1.4.12
  Then nothing moves, or respectively nothing is lost or overlaps

# NR-002, NR-003 (NFR-1)
Scenario: Budgets hold
  Given a production build with 50 apps and the mobile profile
  Then S2, S3 and S4 meet every number of NR-002, and every page meets NR-003
Scenario: A budget is exceeded
  When a change adds 200 KB of JavaScript to an app screen
  Then CI fails

# NR-004 (NFR-2)
Scenario: Load
  Given 200 apps, 20,000 activity rows, 10 requests at once and 20 per second
  Then reads have a p95 under 300 ms and writes under 500 ms, purge included, "Delete all data" excluded
Scenario: The number of queries does not grow
  Then the overview, the inbox and S3 use the same number of queries with 10 and with 200 apps
Scenario: Page limits
  When a list is requested with `limit=100000`
  Then the answer is 422
Scenario: No page waits for GitHub
  Given every request to GitHub hangs
  Then all pages answer within their budget

# NR-005 (NFR-3)
Scenario: Slow and hanging services
  Given a server that never answers
  Then every GitHub call ends after 15 seconds and every registry call after 10 seconds
Scenario: Retries
  Then only reads are repeated, at most twice, with backoff and jitter, and only after a network error, 502, 503 or 504

# NR-006 (NFR-5)
Scenario: The list is complete
  When the release is prepared
  Then every Level 1 and Level 2 requirement of ASVS 5.0.0 is marked passed, not applicable with a reason, or failed with an issue
  And no failed one is critical or high

# NR-007 (NFR-6, SR-7)
Scenario: Sealed key
  Given `DEVBOARD_ENV=production` and an unsealed key, a wrong `APP_ENCRYPTION_KEY` or a changed file
  Then `worker` does not start and names the setting, not its value
Scenario: No credential at rest
  When a full sync has run
  Then a search of all tables for the marker token and key finds nothing, and `web` has neither the key file nor `APP_ENCRYPTION_KEY`

# NR-008 (NFR-6, SR-1 to SR-4)
Scenario: Every route is accounted for
  When a route is added without `requireOwner()` and without an entry in the public list
  Then the inventory test fails
Scenario: Without a session
  Then every protected API route gives 401 and every page goes to S0
Scenario Outline: Cross-site requests
  When a state-changing request has <headers>
  Then the answer is <status>
  Examples:
    | headers                                               | status |
    | `Sec-Fetch-Site: same-origin`                         | 2xx    |
    | `Sec-Fetch-Site: cross-site`                          | 403    |
    | no `Sec-Fetch-Site`, `Origin` equal to `APP_URL`      | 2xx    |
    | no `Sec-Fetch-Site`, another `Origin`                 | 403    |
    | neither header                                        | 403    |
    | same-origin with a form body                          | 415    |
Scenario: A new token at each sign-in
  Then the token differs from the previous one, and the previous session of that browser is gone
Scenario: The owner changes
  Given a session of the previous owner
  When `OWNER_GITHUB_ID` changes and the new owner signs in
  Then the old session is refused, before and after that sign-in
Scenario: The session cannot be checked
  Given the database cannot be read
  Then the owner check fails with 500 and not with 401, and nobody gets in

# NR-009 (NFR-6, SR-5)
Scenario: Limits
  When one address sends 11 sign-in requests in a minute
  Then the 11th gets 429 with `Retry-After`
Scenario: A forged client address
  Given `X-Forwarded-For` values beyond `TRUSTED_PROXY_HOPS`
  Then they are ignored
Scenario: A large body
  When a request body is larger than 64 KB, or a webhook larger than 5 MB
  Then the answer is 413, and never more than 128 KB of the body is kept, or 5 MB for a webhook
Scenario: A large body behind proxy.ts
  When a body of 64 KB and one byte, or of 3 MB, is sent to an API route
  Then the answer is 413, and no handler sees a part of the body
Scenario: Deliveries that stop
  Given 60 deliveries that stop before their body is complete
  When a real delivery arrives
  Then the real one is answered at once, and all 60 are closed soon after 10 seconds
Scenario: Unfinished requests elsewhere
  When requests with unfinished bodies of 5 MB are sent to any other address
  Then `web` keeps at most 128 KB of each body
  And the reference proxy ends them after 10 seconds
Scenario: Too many pages
  When one address asks for 301 pages in a minute without a session
  Then the 301st causes no database query and shows a general error page
  And requests to the API are not counted with the pages
Scenario: A flood over IPv6
  Given 5,000 IPv6 networks have used up the memory for sign-in
  When a new client signs in over IPv4
  Then it has its own limit of 10 a minute
Scenario: Malformed JSON
  When a request body is not valid JSON
  Then the answer is 400 with the code `malformed_json`, and a body that is valid JSON but breaks the schema gets 422 with `validation_failed`

# NR-010 (NFR-7, SR-9, SR-11, SR-13)
Scenario: XSS fixture set
  Given the fixture set in Markdown, release notes, titles, descriptions and YAML links
  When every page that shows them is opened
  Then no script runs, no event handler or style is left, and the CSP reports no violation
Scenario: Images
  Then an image shows as the link "Image: alt text (opens external site)" and is not loaded
Scenario: Limits
  Given a file over 1 MB, an alias bomb, 10,000 nested lists or a slow pattern
  Then the file gets a warning code within 5 seconds and the sync goes on
Scenario: A new pipeline version
  When `renderer_version` changes
  Then stored sources, release notes included, are rendered again without a request to GitHub
Scenario: A file uses up the memory
  When a parse reaches its memory limit in one large list
  Then the file gets a warning code, the worker goes on, and the next app syncs

# NR-011 (NFR-7, NFR-8, SR-10, SR-16, SR-19)
Scenario: Headers
  Then every page has the CSP of ADR-0006 with a new nonce, `nosniff`, the referrer and permissions policies, and `Cache-Control: private, no-store` when signed in
  And HSTS is sent, except for `localhost`
Scenario: Foreign host
  When a request has a `Host` that is not the host of `APP_URL`
  Then the answer is 421, except for `/healthz` and `/readyz`, and for requests that Next.js answers before `proxy.ts` (`//x`, full URLs, `TRACE`, `/_next/data/<build id>/…` without `.json`), whose answers hold no data and do not lead to another host
Scenario: A foreign host at the reference proxy
  When a request with a foreign `Host` asks for `/x`, `//x`, a full URL, or uses `TRACE`
  Then the proxy answers 421 and `web` receives nothing
Scenario: A delivery for another host
  Given a production build without the reference proxy
  When a signed delivery to `/api/webhooks/github` has a foreign `Host`
  Then the answer is 421 with the code `wrong_host` and every security header, and the body is not read
Scenario Outline: The exception fits one address only
  When a request with a foreign `Host` asks for <address>
  Then no handler runs, and the answer is 421, or one that Next.js gives without data
  Examples:
    | address                                            |
    | /API/webhooks/github                               |
    | /api/webhooks/github/                              |
    | /api/webhooks/%67ithub                             |
    | //api/webhooks/github                              |
    | /_next/data/<build id>/api/webhooks/github.json    |
Scenario: Host with a port or upper case
  Then `DEVBOARD.example:443` counts as `devboard.example` for an `https` address
Scenario: TLS at the proxy
  When a client that can use TLS 1.1, as a control connection to another server shows, offers at most TLS 1.1 to the reference proxy
  Then the handshake fails, and it succeeds with TLS 1.2 and with TLS 1.3

# NR-012 (NFR-7, SR-12)
Scenario Outline: The fetch wrapper
  When server code requests <url>
  Then the request is <result>
  Examples:
    | url                                          | result  |
    | https://api.github.com/repos/a/b             | allowed |
    | https://github.com/login/oauth/access_token  | allowed |
    | https://github.com/a/b                       | refused |
    | https://api.github.com.evil.test/            | refused |
    | http://api.github.com/                       | refused |
    | https://169.254.169.254/                     | refused |
Scenario: Redirects
  Then a redirect is followed only from and to `api.github.com`, only for `GET` and `HEAD`, and at most 5 times
Scenario: A very large answer
  When an answer is larger than 10 MiB
  Then it is refused
# The hosts are a fixed list. A name of the list that leads to a private address is not noticed,
# but the server there has no valid certificate.

# NR-013 (NFR-8, SR-15)
Scenario Outline: Nothing is left
  Given a marker repository whose name appears in titles, files, users and links
  And a failed GitHub request, a failed query, a job timeout and an ANALYZE for it
  When <action> is done
  Then a search of every table and index of every schema, `pgboss` and `pg_catalog` included, finds the marker nowhere
  Examples:
    | action                 |
    | a purge                |
    | a revoke of the access |
    | "Delete all data"      |
Scenario: Shared contributors
  Given two apps with the same contributors that sync during the purge of one
  Then the other app keeps its contributors
Scenario: Retention
  Then every period of architecture §6 is applied by the daily `maintenance` run, except that jobs are cleaned up by pg-boss, and that old data stays without a record of the last 14 days (R-042)
Scenario: pg-boss cannot save the end of a job
  When its own statement fails, or the deadline of a job passes and the handler obeys
  Then the job table holds only a code

# NR-014 (NFR-6, NFR-8, SR-8)
Scenario: Every container
  Given marker secrets, names, search texts and OAuth `code` and `state` values
  When sign-in, a search, a proxy error, a failed GitHub request, a failed query, an uncaught page error, an unhandled rejection, a purge and "Delete all data" have happened
  Then the logs of `proxy`, `web`, `worker`, `migrate`, `db` and `backup` hold no marker
Scenario: Caddy's error log
  Given `web` is stopped
  When `/apps/marker-owner/marker-repo?q=marker` is requested
  Then Caddy logs an error entry without the URI, the headers, the query and the referrer
  And the test fails if the filter is removed from the Caddyfile
Scenario: Browser output
  Then responses and `.next/static` hold no marker secret

# NR-015 (NFR-9)
Scenario: GitHub is down
  Given GitHub does not answer for 45 minutes
  Then every page works with cached data, and the stale banner shows once data is over 30 minutes old
Scenario: The worker is down
  Then `web` works and `/readyz` stays 200
Scenario: The database is down
  Then `/readyz` gives 503, `/healthz` gives 200, and pages show S8 without internals

# NR-016 (NFR-10)
Scenario: The same sync twice
  Then all rows are equal except the sync times
Scenario: An older sync ends later
  Given two syncs of one app, and the one that started later stored first
  Then the result of the older one is discarded
Scenario: Interrupted store
  When the connection is lost during the store transaction
  Then the app has all old values or all new ones
Scenario: An item changes during a sync
  Given an issue that is updated after the sync started and after its page was read
  Then the next sync stores the new version
Scenario: A part of the items cannot be read
  When a page is missing or GraphQL answers with errors
  Then nothing is stored, and `last_synced_at` and the validators stay as they were
Scenario: GraphQL is behind the probe
  Given the probe shows an issue that the GraphQL answer does not hold yet
  Then the validator of the probe is not stored, and the next sync finds the issue
Scenario: The waiting job does not start too early
  Given a waiting reconcile and an open transaction that asks for another one
  Then a reconcile runs after that transaction is complete, and sees its changes
Scenario: The database is silent when the worker stops
  Then the process ends within 28 seconds after SIGTERM
Scenario: Two writers at the same time
  Given a tick, a result of a sync and a change of the interval that touch the same apps
  When they run at the same time as each other and as "Delete all data"
  Then all end without a deadlock

# NR-017 (NFR-10)
Scenario: Up, down, up
  Then the schema dumps after the first and the second "up" are equal
Scenario: Migration fails
  Then `migrate` exits with an error, `web` does not start, and the log has the migration name and SQLSTATE only

# NR-018 (NFR-11)
Scenario: No text outside the catalogue
  When a component holds a literal UI text or uses an unknown key
  Then lint or the type check fails
Scenario: Unicode
  Then Vietnamese, Arabic, CJK and emoji texts are stored and shown unchanged, and never cut inside a character
Scenario: Dates
  Given a browser in Asia/Ho_Chi_Minh, set to German or to any other language
  Then "22 Dec 2026, 14:05 GMT+7" is in the accessible name and `datetime` holds the ISO value
Scenario: Fixed words in stored HTML
  When a fixed word of `platform/markdown` changes
  Then `RENDERER_VERSION` is raised, so stored documents get the new word

# NR-019 (NFR-12)
Scenario: Engines and widths
  Then J1 to J5 pass on Chromium, Firefox and WebKit, and no page overflows at 320, 375, 768, 1024, 1440 and 1920 px
Scenario: A table with seven columns at 320 px
  Given a table from a repository in a roadmap or in release notes
  Then no word that fits the box is broken, the page does not scroll sideways, and the table scrolls by touch and by keyboard

# NR-020 (NFR-13, SR-19)
Scenario: Clean machine
  Given a clean runner, a copy of `.env.example` and throwaway credentials
  When `docker compose up` runs
  Then `/readyz` gives 200 over `https://localhost` and the sign-in page shows
Scenario Outline: Wrong configuration
  Given `NODE_ENV=production` and <setting>
  Then the process stops and names the variable without its value
  Examples:
    | setting                                                        |
    | a missing required variable                                    |
    | no `DEVBOARD_ENV` and an `http` `APP_URL`                      |
    | `DEVBOARD_ENV=production` and `GITHUB_API_URL` set             |
    | `DEVBOARD_ENV=test` and `APP_URL=https://devboard.example.com` |
Scenario: Example file
  Then `.env.example` lists every variable that `platform/config` reads, and no secret has a value
Scenario: Worker health
  When no tick has finished for 3 minutes
  Then the worker's `/healthz` fails

# NR-021 (NFR-14, SR-17)
Scenario: Pull request checks
  When a pull request has 79% diff coverage, an unpinned Action, a secret or a high-severity package
  Then CI fails

# NR-022 (NFR-8, NFR-10, SR-15, SR-16)
Scenario: Restore with later purges
  Given a backup, a purge after it, and the exported exclusion list or complete logs
  When the backup is restored and `pnpm db:after-restore` runs
  Then the purged repository is gone, all sessions are gone, and only then `worker` may start
Scenario: The later purges are not known
  Given logs that start after the backup and no exported list
  Then the command prints the apps and stops until the owner confirms
Scenario: "Delete all data" happened after the backup
  Then the command stops until the owner confirms that the data should come back
Scenario: The backup is encrypted
  Then no plain dump is ever written, and a changed file is refused

# NR-023 (NFR-13, SR-18)
Scenario: Events
  When sign-in, refusal, sign-out, a bad signature, a CSRF refusal, a rate-limit hit, a purge and "Delete all data" happen
  Then each gives one structured entry without personal data
Scenario: A stopped worker is noticed
  Given the worker is gone for 5 minutes
  Then the example alert fires on the missing target

# NR-024 (NFR-5, NFR-8, SR-14, SR-16)
Scenario: Runtime role
  When the role of `web` or `worker` tries to create or change a table
  Then PostgreSQL refuses it
Scenario: Injection
  Given `'; DROP TABLE apps; --` as search text, filter, cursor and repository name
  Then it is treated as text or refused with 422
Scenario: No open port
  Then the Compose file publishes no port of `db` or `worker`
Scenario Outline: TLS to PostgreSQL
  Given the running Compose stack
  When `<service>` is connected to `db`
  Then `pg_stat_ssl` shows TLS 1.2 or higher for each of its connections

  Examples:
    | service |
    | web     |
    | worker  |
    | migrate |
    | backup  |
Scenario: A connection without TLS is refused
  When a client asks `db` for a connection without TLS
  Then PostgreSQL refuses it
  And DevBoard's own client refuses a `db` whose certificate is not from the instance's own authority
  And DevBoard does not start in production with a database address that turns TLS off

# NR-025 (NFR-4, NFR-12)
Scenario: Tokens
  When a component uses a raw colour or an arbitrary pixel value outside the allowed list
  Then lint fails
Scenario: Screenshots
  Then S0, S2, S3 (each tab), S4, S5 and S6 match at 320, 768, 1024 and 1440 px in both themes, and S2 and S4 also in loading, empty, error and stale
```

### NR-023: who records each security event
The scenario "Events" is proven part by part in the producer task, and as a whole in T-120. Names and reasons are the lists in `platform/logging/security-events.ts`. A delivery that is too large counts as a webhook refusal.

| Event | Producer task |
|---|---|
| Sign-in success | T-029 |
| Sign-in refusal | T-029 |
| Sign-out | T-112; T-155 for "Sign out everywhere" (the same event with the scope `all`) |
| Bad webhook signature | T-102 |
| CSRF refusal | T-028 |
| Rate-limit hit | T-015 |
| Purge | T-066 |
| "Delete all data" | T-109 |

## Handover checklist
Items carried from earlier gates and from architecture §8, and where they are specified.

| Source | Item | Requirement | Task |
|---|---|---|---|
| Design gate 1; constraint 1 | Inbox skeleton height | R-028 | T-093, T-128 |
| Design gate 2; constraint 2 | Absolute dates on S3 and S5 | R-036, R-045 | T-017, T-078, T-104 |
| A-UX13; constraint 3 | Popover for the breakdown | R-014 | T-072 |
| Constraint 4 | Budget meter shows the tighter limit | R-045 | T-103, T-104 |
| Constraint 5 | GitHub controls the grant | R-004 | T-062 |
| Constraint 6 | Private package text | R-023 | T-086, T-087 |
| Constraint 7 | Personal account only, in onboarding and README | R-004 | T-062, T-133 |
| Constraint 8 | Star chart texts | R-025 | T-089, T-091 |
| Constraint 9 | "Sync failed" uses the sync error state | R-010, R-036 | T-046, T-074 |
| Constraint 10 | Unknown result of purge and deletion, `running` after a failed deletion | R-009, R-040 | T-105, T-110, T-111 |
| Constraint 11 | "Access denied" is tested with the fake GitHub | R-002 | T-029, T-136 |
| A-AR8 | Exemption from the write limit | R-039, NR-004 | constitution §4 |
| Architecture gate 1 | Retry step, partial outage, broken repositories | R-032 | T-044, T-046, T-047, T-055, T-153 |
| Proposals of 2026-12-24 | Write access of the GitHub App | R-003 | T-042, T-058, T-136 |
| Proposals of 2026-12-24 | Bodies held in memory, `Host` check at the proxy | NR-009, NR-011 | T-011, T-102, T-160 |
| Proposals of 2026-12-24 | New writes wait behind a waiting deletion | R-039, R-046 | T-159 |
| Architecture gate 2 | Daily totals | R-042 | T-114 |
| Architecture gate 3 | Worker gaps | R-033 | T-039, T-056 |
| Architecture gate 4 | `clock_timestamp()` | R-039, R-040 | T-109, T-110 |
| ADR-0004 | Two-worker test | R-033 | T-056 |
| ADR-0007 | Full-size deletion and `TRUNCATE` rule | R-039 | T-118 |
| SR-15 | Leak test over all tables | NR-013 | T-117 |
| ADR-0008 | Caddy log filter test | NR-014 | T-120 |
| ADR-0007 | Restore test | NR-022 | T-121 |
| SR-19 | Host check test | NR-011 | T-011 |
| NFR-8, SR-16 | TLS at the proxy and to PostgreSQL | NR-011, NR-024 | T-018, T-152, T-141, T-121 |
| FR-30, ADR-0006 | Network capture test | R-043, NR-012 | T-125 |

## Out of scope
- Everything in the PRD's non-goals NG1 to NG8: writing to GitHub, other hosts, multi-user or SaaS, editing in DevBoard, analytics of the apps' users, email, Slack or push notifications, other registries, and repositories of organisations.
- Everything in the PRD's "Later" list, including an in-app Stats panel and a Vietnamese translation.
- Images inside repository Markdown (A-UX8).
- Changing GitHub's grant from inside DevBoard.
- More than one active worker, a second `web` process, distributed tracing.
- Deployment and the choice of a host. They belong to the deployment stage and need the user.
