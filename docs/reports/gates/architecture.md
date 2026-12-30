# Gate report — architecture
Gate: architecture_approved  Stage: architecture  Result: PASS

Final review of attempt 3. It covers the artifacts as they stood on 2026-12-23 at 23:00 local time, and replaces the earlier attempt-3 report, which described an older version. There is no blocker and no major finding. Four minor findings are open on the architecture, and one on the product edits.

This PASS covers the architecture only. It does not approve the wording of the edited PRD and UX texts, clarifications D, E and F, or any residual risk. Those wait for the user.

Scope: `docs/architecture/architecture.md` (arch), `docs/architecture/threat-model.md` (TM), ADR-0001 to ADR-0008. Second scope: the in-place edits to approved documents, in their own section below.

## Evidence run by the reviewer

**On the final version**

| Check | Result |
|---|---|
| `orchestrator.py check architecture` | 3/3 `ok` |
| Read | ADR-0004, ADR-0007 and ADR-0008 from the decision on, the changed parts of ADR-0005, and every changed line in arch, TM, the exceptions proposal, PRD, brief and UX spec. ADR-0001, 0002, 0003 and 0006 are byte-identical to the version read before |
| Structure, by script | Template sections of arch and TM present, no unfilled placeholder, SR-1 to SR-21 and T1 to T37 complete, 27 entities |
| Second simulator compared with the written rules | Follows them for slots, tokens, reserve, breaker, pauses and restart |
| Same simulator, outages with 100 and 200 apps, 300 seeds each | At most 13.9 minutes after the stop is taken off. The worker's result holds |
| Same simulator, 2 to 30 apps, 1 to 15 minutes in steps of 30 s | Up to 16.57 minutes with 2 to 5 apps: Finding 1 |
| Variant: one GitHub endpoint down, or random failures | Up to 18.9 minutes after 30 minutes: Finding 1 |
| "Delete all data", 200 apps, 1,008,000 rows in each sync table, PostgreSQL 18, busy machine | Children first: 4.7 to 8.6 s. Behind a 9 s writer: 14.8 s in total. `apps` first: stopped at 30 s |
| Deletion result | `running` four times behind the 9 s writer. A request past its deadline, or 31 s late, was refused and read `not_completed`. With the lock still held past the deadline it read `running`, then `completed` |
| Two workers | The second stood by. When the holder's lock session was ended, the holder exited, and the second closed the old job 15 s after getting the lock. No overlap |
| Queue policy | `stately` accepts a request during a running job; `exclusive` refuses it (tested on the earlier version) |

**On the earlier version of attempt 3, parts that did not change:** full read of all artifacts, the PRD, three standards and templates; `check_tokens.py` and `contrast.py` (0 errors, 0 failures in 71 pairs); search of 81 tables after failed jobs, purge and delete-all (clean); query plans without planner statistics (overview at most 70 ms); normal-use freshness (at most 13.2 minutes).

**Not run:** the worker's full set of 40,920 runs, live GitHub calls, the freshness-metric query, the flood test of the status endpoint, a frozen worker or lost network, the Next.js console guard, import and soak timing, container logs, the restore command, links and package versions. `design-system.md` and `accessibility.md` were not read again in full. No application code exists, so no control was tested in the product.

## Earlier findings

| Finding of the previous report | Now |
|---|---|
| 1 Short outages pass 15 minutes | Fixed for the cases reported (100 and 200 apps, broken repositories). Other cases remain: Finding 1 |
| 2 Statement timeout stops "Delete all data" | Fixed. Order and limits stated and tested |
| 3 False "Nothing was deleted" | Fixed. A deadline is checked after the lock; `not_completed` is final |
| 4 Single worker not enforced | Fixed. Session lock, standby, 15 s wait. Wording gap: Finding 3 |
| 5 Reconcile requests lost | Fixed. `stately`, and a named share |
| 6 Freshness metric without exclusions | Fixed by `sync_pauses`, but it brings Finding 2 |
| 7 Simulation differences | Fixed. Listed in ADR-0005 |
| 8 `.env.example` departure | Fixed. Recorded as pending in arch §8 and the proposal |
| P1 Personal-account limit | Fixed. PRD NG8, brief §7, UX spec S1 |
| P2 Meaning of G3 | Open. Waits for the user |

Both major findings of attempt 2 stay fixed: freshness in normal use, and repository names in the job table.

## The questions about the new design

- **Lock lost while work is in flight.** Safe. The process exits within 10 seconds, the next worker waits 15, and the store rule discards older results. A process frozen for longer can send a few more requests; ADR-0004 says so.
- **15-second wait and freshness.** Harmless. Worker stops with a 20-second restart gave at most 13.1 minutes in the worker's runs.
- **Breaker closed in a partial outage.** This is a real gap: Finding 1.
- **`running` for up to 30 seconds after a failed delete.** Acceptable. It happens only when the answer was lost. A normal failure is reported at once, and constraint 10 in arch §8 covers the text.
- **28.2 s against a 30 s limit.** Acceptable. That figure includes a 9 s wait and a loaded machine, and my runs were faster. A miss rolls everything back and is reported. ADR-0007 requires a full-size test on the reference host and names a fallback above 15 s.
- **Budget shares.** They still add up: 36% scheduled, 5% star history, the rest shared, 50% cap for everything. Reconcile needs 0.1% to 0.3%.

## Checklist

| Item | Result | Evidence |
|---|---|---|
| G1 Ranked attributes and NFRs map to decisions | PASS (minor) | arch §1: 7 attributes, 14 NFRs. NFR-3 holds in normal running. Finding 1 |
| G2 ADR-0001 with alternatives | PASS | Three framework, three database, two data-access options |
| G3 Data classified; retention and encryption defined | PASS (minor) | arch §6, with the two new tables. Finding 2 |
| G4 Threat model covers every boundary; high risks mitigated or accepted | PASS | TM §2, §3: 8 boundaries, 37 threats, a mitigation for each high risk. TM §5 records no accepted risk |
| G5 Environments, observability, secrets, budgets | PASS (minor) | arch §8, §9; ADR-0008. Findings 2 and 3 |
| Traceability: NFR to decision, FR to home, boundary to threats | PASS | arch §1, TM §2 |
| Standard: security §1 | PASS | ADR-0002, SR-19. The `.env.example` departure is disclosed and pending |
| Standard: security §2 to §8, §10 | PASS | ADR-0003, 0006, 0007; arch §8; TM |
| Standard: security §9 AI | N/A | The product uses no LLM |
| Standard: api-design §1 | PASS | `specs/api/openapi.yaml` named; the standard places it in the specification stage |
| Standard: api-design §2 to §8 | PASS | arch §7, §8 |
| Standard: performance §1 to §4, §6 | PASS | arch §8. The user decided the NFR-2 exemption |
| Standard: performance §5 mobile | N/A | Web only |
| Agreement with PRD and design documents | PASS | Lost-answer texts are handed to the specification (arch §8, constraint 10) |
| Templates: all sections kept | PASS | Checked by script |
| No claim of approval beyond the facts | PASS | Decisions, pending wording and unconfirmed items are kept apart |

## Findings

All are minor. Fix them before or in the specification stage.

1. **Minor: with very few apps, or in a partial outage, age minus the stop can still pass 15 minutes.**
   - **Location:** ADR-0005, "Circuit breaker" and "The stop tests of FR-23"; ADR-0004, retry steps; arch §1 (NFR-3) and Q-6 ("stays within 15 minutes").
   - **Evidence**, default interval:

     | Case | Worst age minus stop | Runs above 15 |
     |---|---|---|
     | 2 to 5 apps, whole outage of 5.5 minutes | 16.57 min | 194 of 13,920, all lengths together |
     | 200 apps, one endpoint down for 30 minutes | 18.88 min | 60 of 60 |
     | 50 apps, the same | 18.13 min | 60 of 60 |
     | 200 apps, half of all requests fail for 30 minutes | 18.12 min | 60 of 60 |

     Partial outages of 3 and 10 minutes stayed at or below 14.8.
   - **Cause:** in these cases failures count against each app before the breaker opens, or it stays closed because its test request succeeds. The app then waits up to 8 minutes, or for its next slot. A partial outage is also not stored as a pause, so the freshness metric counts it as DevBoard's fault.
   - **Also:** the ADR calls 13.85 minutes "the worst case, which leaves 1.15 minutes", but gives 14.1 for 5 apps three lines later. It lists partial outages as not modelled, without the effect.
   - **Why minor:** it needs an outage, adds at most about 4 minutes, and the true age is shown. FR-23's own tests (50 apps, 10 minutes) pass.
   - **Fix:** for outage-type failures, keep the retry step at 2 minutes at most and put these apps back as due after the first success. Define whether a partial outage is a pause. Test 1 to 10 apps and one failing endpoint, and correct the two sentences.

2. **Minor: the nightly totals may be skipped, because the freshness check now writes to the same table during the day.**
   - **Location:** arch §6, "FR-30 metrics stay answerable" and "Freshness metric"; ADR-0004, `maintenance`.
   - **Evidence:** `maintenance` adds up "every finished day that has no totals yet". Each tick now writes `freshness_checks` for the current day into `usage_daily_stats`, so every day already has rows. Read literally, completed, failed and peak-budget totals are never written, and raw events are deleted after 14 days. Found by reading; nothing is built.
   - **Fix:** decide per metric, or store a "totals done" mark per day, and delete raw events only after that mark. Add a test.

3. **Minor: a rolling restart is said to be recorded as a stop, but the rule skips it.**
   - **Location:** ADR-0004, "Rolling restart" and "Heartbeat and pauses".
   - **Evidence:** the gap is given as 15 to 20 seconds and "is recorded as a worker stop". A stop is recorded only for a gap of over 30 seconds. The text also does not say that only the lock holder writes the heartbeat; a standby that writes it would hide a real stop.
   - **Fix:** choose one threshold, and name the lock holder as the only writer.

4. **Minor: the deadline check does not name the right clock.**
   - **Location:** ADR-0007, "Deadline".
   - **Evidence:** "by the database clock" can be read as `now()`, which stays at the start of the transaction. The check after the lock would then never see the time spent waiting. The worker's test used `clock_timestamp()`, which works. `transaction_timeout` remains as a second guard.
   - **Fix:** name `clock_timestamp()` for the deletion and for the status read.

## In-place edits to approved documents

**Verdict: PASS on content, with one minor finding. It is not an approval of the wording.**

| Question | Result | Evidence |
|---|---|---|
| Do the edits stay within the user's decisions? | Yes, with disclosed extras | FR-18, FR-16, FR-23, NFR-2, NFR-3 and the new NG8 follow the decisions. The proposal names what goes further: an outage counts as a forced pause, the registry link is hidden too, and no upper limit is given for delete-all |
| Is the new personal-account text consistent? | Yes | PRD NG8, brief §7, UX spec S1 and arch A-AR1 say the same. The §10 line says "not an approval" and that the wording awaits the user |
| Were other texts changed? | Yes, all disclosed | Clarifications D, E and F are marked as not put to the user |
| Are they testable? | Yes | Each requirement has a fixture or measurable result, and Gherkin scenarios in the proposals. NG8 is a scope limit |
| Do they agree with the architecture and UX spec? | Yes | Same meaning of normal running, true age, private packages, all-or-nothing deletion and star totals |
| Does any document claim an approval? | No | The wording is pending, and no orchestrator approval is claimed |
| Was the normal route followed? | No, and it is disclosed | The product stage was not re-entered. The recorded product and design approvals cover the old wording |

- **P2. Minor: G3 keeps an ambiguous exclusion.** "Rate-limit exhaustion" may include delays caused by DevBoard's own 50% budget. The architecture uses the stricter reading and says that the user has not chosen. Fix: the user picks one meaning.

## Human decisions

| Item | Blocks this gate | When it is needed |
|---|---|---|
| Exact wording of FR-18, FR-16, FR-23, NFR-2, NFR-3 and NG8 | No. The approach is decided | Before requirements are derived from it |
| D: `.env.example`, a departure from the security standard | No. If rejected, the values move to the README | Before the constitution is written |
| E: `github.com` as a host | No. Sign-in cannot work without it | Specification stage |
| F: network capture in FR-30 | No | Specification stage |
| Meaning of "rate-limit exhaustion" in G3 | No. The stricter reading is used | Before the metric query is specified |
| 30-second limit for delete-all | No. It is marked as a design value | With the wording review |
| RR-1 to RR-7 | No. All are medium or low after mitigation, and none is recorded as accepted | The maintainer decides before release |

## Risks accepted
None. The reviewer accepts no risk on the maintainer's behalf. The minor findings above stay open.

## Reviewer
`gate-reviewer`, 2026-12-23
