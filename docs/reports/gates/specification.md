# Gate report — specification
Gate: spec_approved  Stage: specification  Result: PASS

Attempt 5, on 2026-12-24. **The Result above applies to the current content, after the author's corrections.** No blocker, no major and one minor finding. The six minor findings of the first review are fixed; the delta review below checked the corrections. This is a review result, not an approval by the user. RF-1 to RF-4 are still undecided, and their tasks stay blocked.

Scope A (this gate): `specs/constitution.md`, `specs/requirements.md`, `specs/plan.md`, `specs/tasks.md`, `specs/api/openapi.yaml`, `specs/security/asvs-l2.md`, `openspec/changes/outage-and-lifecycle-rules/proposal.md`.
Scope B (content only, see the end): the uncommitted edits in `docs/product/` and `docs/design/`, and `openspec/changes/v1-scope-decisions/proposal.md`.

## Delta review of the corrections

Changed since the first review, by checksum: `plan.md`, `tasks.md`, `requirements.md`, both proposals and `prd.md`. `openapi.yaml` and `asvs-l2.md` are byte-identical to the first review. The author's three source files for `requirements.md` did not change; only generated lines differ, such as the tasks per requirement.

| Check on the current content | Result |
|---|---|
| `orchestrator.py check specification`, `validate` | 4/4 `ok`; `workflow.yaml OK` |
| Reviewer's own script, graph | 158 tasks, no cycle, no dependency on the same or a later group, no common file between unordered tasks |
| Same script, scenarios | 46 R, 25 NR, 365 scenarios, all assigned. NR-016 "Two writers at the same time" is named by T-103 only |
| Same script, blocked and free | 14 blocked and 68 free, equal to the lists in `tasks.md`. The other 76 tasks are `todo` but have a blocked ancestor |
| Plan §4.2 | 31 rows. Each task has T-031 as an ancestor, names ADR-0007 and has the named test |
| File freeze | No file changed between the start of the delta review and the writing of this section |

| First finding | Status | Evidence |
|---|---|---|
| 1 Acceptance and order | Fixed | T-103 owns the scenario, has a test for all three writers, and depends on T-047 and T-157. T-109 has every writer of §4.2 as an ancestor except T-114, T-115 and T-039. Its "Done when" says that these prove their own case, and each has the test |
| 2 Lock table | Fixed | Row for T-051, retention in the row and tests of T-114, `star_backfills` in the row and tests of T-060. T-051 and T-052 have no order between them, so T-051 has to test with a transaction that it opens through the module of T-031 |
| 3 Order of job rows | Fixed | §4.2 rule 4 and a test in T-100. The exception for `app-sync-scheduled` holds, see below |
| 4 Proposal against tasks | Fixed | The heartbeat rule is in the table of gaps and in §5; plan C-19 and C-20 match. The import has its own row |
| 5 Star history retry | Fixed, with new Finding 1 | T-053 calls the port and tests the call. T-089 owns the port and tests a failed, a missing and a stub-ended backfill, and the repeated total check |
| 6 PRD count, repeated point | Fixed | `prd.md` §10 says three readings; the proposal lists each point once |

**Only the tick fills `app-sync-scheduled`.** Checked against ADR-0004 and the tasks:
- ADR-0004 names the tick as its only source. Manual refresh, webhook, import and unhide use `app-sync`.
- Unhide (T-064) goes through `sync/queue-app`; import (T-060) and webhooks (T-102) name `app-sync` in their tests.
- An interval change (T-103, T-047) only recalculates due times.
- After a failed or lost job the due time stays in `apps`, and the next tick queues the app. At worker start and at the end of a pause the tick itself runs.
- The queue of the tick is `exclusive`, so two ticks do not run together.

**The stronger lock of T-060 needs no decision before the task starts.** It differs from the wording of ADR-0007, and the proposal now says so openly. It is safe: PostgreSQL takes this lock anyway when the import updates the row, and taking it first avoids the upgrade. The only cost is that an import and a purge wait briefly for each other. Undoing it later changes one lock mode. T-060 also cannot start before the user has decided on RF-1, in the same proposal. The user must still see the row in the architecture review.

**Waiting tasks.** `tasks.md` is clear enough: "A task that depends on a blocked task waits as well", followed by the 68 tasks that do not. T-103, for example, waits for T-044, T-046, T-047, T-153, T-156 and T-157, although its status is `todo`. Whoever starts tasks must use the list of 68 or the dependencies, not the status alone.

**Not repeated in the delta review:** the PostgreSQL lock tests, because no lock mode changed, and everything under "Not run" below.

## Evidence run by the reviewer

This section and the checklist come from the first review of attempt 5. Where a number differs, the delta review counts. "Finding" in the checklist means a finding of the first review, now fixed.

| Check | Result |
|---|---|
| `orchestrator.py check specification`, `validate` | 4/4 `ok`; `workflow.yaml OK` |
| Reviewer's own script on `tasks.md` | 158 tasks (88 M, 70 S), 10 milestones, no cycle, no dependency on the same or a later group, no common file between unordered tasks |
| Same script, scenarios | 46 R, 25 NR, 365 scenarios. Each is named by at least one task (NR-003 shares its scenarios with NR-002). No task names an unknown scenario. Every requirement has a task |
| Same script, blocked tasks | 14 blocked, exactly the claimed IDs; 68 free, equal to the list in `tasks.md`; no free task has a blocked ancestor |
| Same script, milestones | Task counts and requirement lists of plan §2 match for M0 to M9 |
| Same script, longest chain | 24 days with S as half a day and M as one day, from T-001 through T-043, T-153, T-053, T-109 and T-124 to T-135. T-031 is not on it. The longest chain of free tasks takes 9.5 days |
| Plan §4.2 | 30 rows. Each task has T-031 as an ancestor, names ADR-0007, and has the named test |
| Lock tests on a throwaway PostgreSQL 18.7, no network | See the next table |
| RF-1 rules | Words and rules 1 to 11 of R-032, and proposal §2 RF-1, are identical to the author's sources of the previous round. The model was therefore not rerun |
| Quoted old and new texts | All 7 pairs in `v1-scope-decisions` match the PRD before and after. The approved texts quoted in the outage proposal are in the ADRs and the architecture |
| `openapi.yaml` | OpenAPI 3.1.0, 29 paths, 31 operations, every `$ref` resolves, every `x-requirements` ID exists |
| `asvs-l2.md` | 253 different requirements, no unknown task |
| File freeze | Checksums of 30 files under `docs/`, `specs/` and `openspec/` were the same at the start and just before this report was written |

| Lock case, one run each | Result |
|---|---|
| Sign-in with `FOR KEY SHARE`, then a deletion | 0 sessions left |
| Two writers with `FOR KEY SHARE` that both update the `instance_state` row while a deletion waits | No deadlock |
| The same with `FOR NO KEY UPDATE` | No deadlock |
| Interval change that waited for a deletion | Without the check the old value 30 is back; with it the default 15 stays |
| Two transactions that queue jobs for the same two apps in opposite order, both with `FOR KEY SHARE` | **Deadlock.** In the same order: none |
| Retention delete against a deletion | **Deadlock** without the lock; none with `FOR KEY SHARE` |

**The upgrade from a share lock.** "No deadlock in 3 tries" is weak evidence alone. Two things support the claim. The reviewer's run on version 18 agrees. To the reviewer's knowledge, PostgreSQL also lets a transaction that already holds a lock on a row skip the queue for that row; the source code was not checked.

**Not run:** product code and constitution commands (no code exists), the simulation model, `redocly lint`, live GitHub calls, Compose and TLS tests, `actionlint`, package versions, pg-boss itself. The job test used a table with a unique index, as the `stately` policy implies.

**The author's lock files:** `spec-a5/lock/out.txt` is invalid, as the coordinator said, and was not used. The two valid outputs were read. They agree with the runs above.

## Checklist

| Item | Result | Evidence |
|---|---|---|
| G1 Constitution: exact commands and thresholds | PASS | constitution §2, §3 |
| G2 Every FR has a requirement with happy and error scenarios | PASS | requirements, Traceability; R-001 to R-046 read in full |
| G3 Every requirement maps to a task; dependencies acyclic | PASS | Script |
| G3 Tasks meet the Definition of Ready | PASS (minor) | Findings 1 and 2 |
| G4 M0 has CI, tokens, primitives, environment validation | PASS | plan §3; T-001 to T-010, T-140 |
| G5 API contract location | PASS | plan §5 |
| Template sections kept | PASS | Four templates compared |
| M0 and M1 can end green without a decision | PASS | No blocked task in either; T-031 (M1.2) comes before T-113 and T-029 |
| T-031 is at most one day | PASS | One module, one test helper, one inventory test |
| T-158 works alone | PASS (minor) | Depends only on T-038. `worker-stop.ts` is a stub until T-039. Finding 4 |
| Pending decisions are marked, and nothing free depends on them | PASS (minor) | Same list in tasks, plan §7 and proposal §4. Finding 4 |
| The proposal lets the user decide | PASS (minor) | Limits at 2.4, 3.0 and 3.6 seconds, and 17 minutes with 30% random `502`, are stated plainly in the summary. Finding 4 |
| Gaps closed in any case (proposal §2) | PASS (minor) | See below |
| Standard: coding-standards | PASS | constitution §1 to §3; T-002, T-139 |
| Standard: testing | PASS | Tests first in all 158 tasks; T-151; race tests on a real database |
| Standard: definition-of-done | PASS (minor) | "DoD checklist complete" in all 158 tasks. Finding 1 |
| Standard: security | PASS | R-039, R-046, NR-008, NR-023; threat model SR-1 to SR-21 have requirements |
| Standard: api-design | PASS | Problem details, page limits; `Clear-Site-Data` on both sign-out operations |
| Standard: accessibility | PASS | NR-001, R-044; T-023, T-126, T-137 for the manual checks |
| Standard: design-system | PASS | shadcn/ui, Inter, tokens only; NR-025, T-002, T-004 |
| Standard: performance | PASS | constitution §3 equals the standard; the exemption is in §4 |
| Standard: git-workflow | PASS | Required checks in T-003 and T-140; `[P]` tasks share no file |
| User status recorded correctly | PASS | RF-1 to RF-4 are shown as proposed or pending everywhere |

## Gaps closed in any case (proposal §2)

| Row | Judgement |
|---|---|
| Closing open pause rows, T-158 | Fills a gap. ADR-0005 ends an outage at "the first success", which a killed worker cannot see |
| Lock for the interval change, T-103 | Fills a gap. The table in ADR-0007 speaks of inserts and deletes, and this is an update |
| App rows in ID order, T-047 | Fills a gap. ADR-0007 orders only `instance_state` before app rows |
| Who sets `instance_state.status`, T-029, T-060, T-109 | Fills a gap. The "Delete all data" part is already in ADR-0007 |
| Only the holder of the lock writes `worker_state`, T-038, T-158 (new row) | Fills a gap. ADR-0004 is silent |
| Stronger lock for the import, T-060 (new row) | Another rule than ADR-0007, but stricter and safe. See the delta review |

None needs a decision before its task starts. The user should still see all six.

## Findings of attempt 4

| # | Subject | Status |
|---|---|---|
| 1 | Sign-in lock without a task | Fixed. T-031 is a dependency of T-113, T-029 and T-155; lock tests in T-029, T-113, T-155 and T-109; R-039 names both kinds of work |
| 2 | Effect of rejecting RF-3 | Fixed. Summary, §5 and T-158 |
| 3 | "15 minutes at 3 seconds" | Fixed. Summary, §3 and R-032 notes |
| 4 | Random `502`; 14% against 13% | Fixed. In the summary; 13% in both files |
| 5 | T-022, star wiring, `Clear-Site-Data` | Fixed. All three |
| 6 | PRD metric reading stated as a fact | Fixed in §6 and §9. A leftover was Finding 6 of the first review |

## Findings

1. **Minor: one list of ports leaves out the new port.**
   - **Location:** `tasks.md` T-139, "Done when".
   - **Evidence:** the list names 11 ports, without `trends/queue-backfill`. The table "Stubs and slots" says that T-139 creates it, T-139 owns the folder, and T-053 calls it. The same "Done when" asks for every stub of the plan in `stubs.json`, so the check would still find it.
   - **Fix, before T-139 starts:** add `trends/queue-backfill` to the list.

## Findings of the first review of attempt 5 (all fixed)

1. **Minor: acceptance that a task cannot meet at its place in the order.**
   - **Location:** `tasks.md` T-052, T-109.
   - **Evidence:** NR-016 "Two writers at the same time" needs a tick, a sync result and an interval change together. Only T-052 names it, but T-047, T-157 and T-103 come later. T-052 is free to start. Their own tests cover tick against interval, and result against deletion, but not all together. T-109 must test "a change of the interval" and one case per writer of plan §4.2, but does not depend on T-103, T-155, T-097, T-114 or T-115. T-114 and T-115 are in its own group.
   - **Fix, before T-052 starts:** move the scenario to T-103, which comes after T-047, and add T-157 to its dependencies. Add T-103, T-155 and T-097 to T-109. Say that T-114 and T-115 prove their own case.

2. **Minor: the lock table leaves out some writes.**
   - **Location:** plan §4.2; T-051, T-114, T-060.
   - **Evidence:** plan §4.1 names T-051 as the writer of `repo_documents`. It has no row and no path to T-031. The foreign key to `apps` limits the harm. The row of T-114 names only the totals, not the retention deletes, which deadlock with a deletion if they skip the lock. ADR-0005 lets the import write a `star_backfills` row with `total_at_start`; the row of T-060 does not list it, and no test of T-060 or T-089 names it.
   - **Fix:** say that T-051 writes inside the transaction of T-052, or give it a row and T-031. Add retention to the row of T-114. Say who creates the `star_backfills` row.

3. **Minor: "so that no two writers can deadlock" is not true for job rows.**
   - **Location:** plan §4.2, order rule 3.
   - **Evidence:** the lock test above. "Refresh all" and a tick with several failing apps or waiting items both put jobs for several apps into `app-sync`. PostgreSQL ends one of the two: the refresh fails, or the tick runs again a minute later. No data is harmed.
   - **Fix:** queue several jobs in the order of the app ID, and add one test to T-100.

4. **Minor: two points of the proposal do not match what is built.**
   - **Location:** proposal §2 and §5; plan §8; T-038, T-158.
   - **Evidence:** "Only the holder of the lock writes `worker_state`" is part of RF-3. T-038 and T-158 are free and build it now, and §5 does not say that it stays if RF-3 is rejected. ADR-0004 is silent on it, so nothing approved is broken. Also, ADR-0007 gives an import `FOR KEY SHARE`, so that it does not wait for a purge. T-060 takes the stronger `FOR NO KEY UPDATE`, because it changes the row itself. The table of gaps does not list this.
   - **Fix:** move the first sentence from RF-3 to the table of gaps, and add a row for the import.

5. **Minor: nothing connects the daily retry of the star history.**
   - **Location:** T-089, T-053, "Wiring"; R-025, "Never a false zero".
   - **Evidence:** ADR-0005 and R-025 say that the daily full pass tries a failed backfill again and repeats the total check. T-053 builds that pass and does not mention stars. T-089 does not own `sync-app.ts`, and there is no port, wiring row or test for the retry. Jobs that T-060 queues before T-089 exists are ended by the stub, so apps imported in development between M3 and M5 never get a history. No release is affected.
   - **Fix:** add a port that the full pass calls, or let the handler of T-089 plan its own daily run. Add the test "a failed or missing backfill runs again the next day".

6. **Minor (Scope B): counts and a repeated point.**
   - **Location:** `prd.md` §10, last change record; `v1-scope-decisions/proposal.md` §2.
   - **Evidence:** §10 says "Two readings in FR-23 are unconfirmed"; §9 lists three, one of them in §6. In the proposal, the point about the freshness metric stands twice, so the list has five entries, while §6 and §8 speak of four.
   - **Fix:** write "Three readings in FR-23 and §6", and delete one of the two points.

## Pending decisions
RF-1 to RF-4 are undecided. The proposal is complete enough to decide on. The user has also not reviewed the six gaps, A-SP2 to A-SP12, A-UX9 to A-UX14, A-AR2 to A-AR5 and A-AR7. RR-1 to RR-7 are open and not accepted.

## Scope B: product and design edits
**Verdict on content: PASS, no open finding.** This is not an approval. The edits match the three decisions as reported to this review, and unconfirmed readings are marked as assumptions. The product and design gates have not reviewed this wording, and the proposal says so.

## Limits of this review
- The freshness figures come from the author's model and the previous review. An error shared by the rules and the model would not show.
- The comparison of the RF-1 rules uses the author's copy of the previous round, because the previous report holds no copy of the rules.
- Each lock case ran once, on small tables made for the test.
- The reviewer has the user's decisions only as passed on by the coordinator.

## Risks accepted
None accepted for the maintainer. The one minor finding does not block this gate. It should be fixed before T-139 starts.

## Reviewer
`gate-reviewer`, 2026-12-24
