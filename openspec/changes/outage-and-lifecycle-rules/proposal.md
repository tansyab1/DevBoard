# Change Proposal — outage-and-lifecycle-rules

| Field | Value |
|---|---|
| Author | spec-author subagent |
| Date | 2026-12-23, rewritten 2026-12-24 |
| Type | tech change (rules of approved ADRs). The part "Decided" follows the PRD change in `openspec/changes/v1-scope-decisions/` |
| Status | **RF-1 to RF-4 and A-SP2 accepted** by the user on 2026-12-29 (§9). The six gaps "closed in any case" and the wording of the decided part were accepted later on the same day. The approved documents hold all of it since 2026-12-29. Still open: A-SP9 to A-SP12 |

## Summary for the user
**What you are asked to decide:** four technical changes, RF-1 to RF-4. Each can be accepted or rejected alone.

- **RF-1, sync while something fails.** You decided that the 15 minutes must hold while up to 10% of the apps are failing or recovering, and that a partial GitHub outage is left out. The approved rules do not do that. In our model, with 20 of 200 apps failing, a healthy app got up to 18 minutes old (21 at the 5-minute setting). On small instances a partial outage was not recognised. The proposal has three core ideas:
  1. Before DevBoard says "GitHub is down", it asks other healthy apps, chosen at random: 2, and if neither answers, 3 more.
  2. Quick retries of a failing app no longer use the budget of the scheduled sync.
  3. The app that has waited longest since its last try goes first, so failing apps cannot jump the queue.

  With these rules the worst true age **seen** within your limit was **13.7 minutes** in 9.3 million model runs, also when the same apps fail again and again. No run passed 15. The rules need two new columns in the table of apps (§4).
- **RF-2:** a day's usage numbers are deleted only when their totals are really saved.
- **RF-3:** short worker gaps (over 10 seconds, for example during an update) are recorded as a stop. If you reject it, only gaps of more than 30 seconds are recorded, as in the approved text.
- **RF-4:** the deadline of "Delete all data" is checked with the real clock time.

**What you should know:**
- **This is a model, not the product.** Task T-055 repeats the cases with the real code and stops the work if the limit fails.
- **Beyond 10% it is best effort.** With 60 of 200 apps failing the worst value seen was 16 minutes, with 100 of 200 it was 20.
- **Three cases inside 10% are not fully covered.** (1) With 1 app, or 2 apps of which one is failing, a partial outage cannot be told from a broken repository, so its time is not left out. (2) If webhooks, refreshes and imports have used up the shared hourly budget, a healthy app whose sync fails once waits for its slot and can reach about 25 minutes before it is fresh again. DevBoard counts it as failing and shows its true age. (3) If GitHub answers 30% of all requests, for all apps, with an error (`502`), healthy apps reached **17 minutes** with 200 apps, although fewer than 10% of the apps were failing at any moment. Read literally, your 15 minutes are broken then.
- **Very slow answers break the limit, with or without these rules.** With 200 apps and 4 workers, the model holds 15 minutes while GitHub answers in **2.4 seconds** on average. At 3 seconds it holds only as long as there is no GitHub outage: with one, 7 of 144,000 runs went over the limit, the worst to 15.4 minutes. At 3.6 seconds it goes over also without an outage.
- **After 30 minutes of a partial outage every app shows "Sync failed"** and gets 4 more points in the attention score. Because every app gets them, the order changes only against apps that had an error before.
- **The official freshness number can look too good.** It leaves out failing apps, and also all checks made while more than 10% are failing. If 5% of all requests time out at random, with 200 apps, it still says 100%, while all apps were fresh in only 13% of the checks. DevBoard therefore shows a strict number next to it.
- **Killed worker, in any case:** if DevBoard's worker is killed during a GitHub outage, the recorded outage would never end, and the freshness number would leave out all time since then. The next worker therefore ends it. This is built whatever you decide on RF-3, like five smaller gaps in the approved texts (§2).
- **A failing app** shows its true age. "Refresh" tries it again at once.

## 1. Why
The architecture gate left four findings for the specification stage (`docs/reports/gates/architecture.md`). Solving them changes sentences in approved ADRs, so the user decides.

| Item | Problem |
|---|---|
| RF-1 | FR-23 and NFR-3 do not hold with 20 of 200 apps failing (§3). The cause is the budget: at 200 apps, normal sync uses about 95% of the released tokens, and quick retries of failing apps take the rest and more. Also, one good answer of any kind resets the count of failures, so a partial outage is often not recognised |
| RF-2 | "Days without totals" is decided by whether rows exist. Freshness rows of the same day already exist, so a day can lose its raw events before its totals are written |
| RF-3 | A rolling restart leaves a gap of 15 to 20 seconds. ADR-0004 calls it a recorded stop, but records only gaps over 30 seconds |
| RF-4 | "The database clock" can be read as `now()`, which is the start of the transaction. A deletion that waited for a lock could then pass its deadline unnoticed |

## 2. What changes

### RF-1 — ADR-0005 and ADR-0004
| # | Topic | Before (approved text) | After | Why it is needed |
|---|---|---|---|---|
| 1 | What starts a test (ADR-0005, "Suspicion") | "5 failed attempts in a row (network error, timeout, `5xx`), from at least 3 different apps, or from all apps if there are fewer. Any successful answer sets the count back to 0" | One sync request that still fails with a network error, timeout or `5xx` after its own retries. No counting | Recognises a partial outage, also with few apps |
| 2 | The test (ADR-0005, "Test") | "one request to an app that synced successfully most recently, a different one each time, without retries. If it succeeds, GitHub works and the breaker stays closed" | The **same kind of request** to **2 other healthy apps at the same time**, and only if neither answers to **3 more**, without retries, chosen **at random**. While the breaker is open, up to 5 at once every 30 seconds. One answer keeps the breaker closed. If there is no other healthy app, `GET /rate_limit` is asked. While the breaker is open and fewer than 2 healthy apps are left, its answer also closes it | Another kind of request says nothing about the one that failed. One app alone may be broken itself. A fixed order ("synced most recently", "not tested for longest") asks the same broken apps again when they relapse, and DevBoard then pauses although GitHub works (§3) |
| 3 | When a failure counts | Not covered | The failing sync **waits for the test**. Its failure counts only if the test got an answer. A sync that a pause ends counts as no failure and no attempt | Clear rule for the sync that opens the breaker |
| 4 | A partial outage that lasts (architecture §6, "Sync error state"; R-013) | "3 consecutive failures, or at once for an access error" | The same, **or** a partial outage that has lasted 30 minutes: every visible app then shows "Sync failed" with the reason that GitHub isn't responding, and gets the 4 points for a sync error in its attention score. The pause and the tests go on | If all apps of a small instance are broken, no failure would ever count, and FR-26 could never show an error |
| 5 | Attempts between slots (ADR-0004, sync queues; and ADR-0005, "Pauses") | "the worker sets `apps.next_sync_at` to 1, 2, 4 and 8 minutes later, but never later than the app's next slot, and once per slot after that" and "The steps of 1, 2, 4 and 8 minutes in ADR-0004 are only for a failure of one app" | **The steps stay.** New: the attempts after failures 1 to 4 run like a webhook sync, in `app-sync` with its own workers and the shared budget (47% cap). Without room, the app waits for its slot and then runs as a normal scheduled sync | They used up the tokens of the healthy apps |
| 6 | Order (ADR-0004, `schedule-tick`; and ADR-0005, "Pauses") | "Queue `app-sync-scheduled` for the apps that are due, oldest first", "the oldest go first afterwards" and, for an app stopped by a pause, "it stays due and goes first after the pause" (ADR-0004) | The app whose **last attempt** started longest ago goes first, successful or not. An app stopped by a pause stays due and keeps its place in this order. The time is stored in the new column `apps.last_attempt_at` | A failing app is always the "oldest" and went first every time |
| 7 | Who pays for the tests | Not covered | The shared budget with the 50% cap; scheduled tokens if it has no room, like `installation-reconcile`. `GET /rate_limit` costs nothing | Tests must work when the shared budget is used up |
| 8 | Requests without a repository: installation, token, repository list | Not covered | The same request is repeated once as the test. They never count as a failure of an app | Without them no app can sync |

**Not changed, only made clear.** A timeout is not in the ADR's list of failures that are retried inside a sync. Contributors, star history, npm and PyPI are not sync requests, so their failures start no test.

**Everything else stays:** opening for 30 seconds at a time, one breaker for all sync, no retries inside a sync from the third failure on, the budget shares, and the fixed slots.

**Dropped since the last draft, because the 10% limit does not need it:** at most 2 of 4 workers for failing apps, at most 2 starts per minute, and the changed retry steps. The start limit was also the cause of the slow recovery (31 minutes) that an earlier gate review found. The draft after that asked "the apps not tested for the longest time"; the gate review showed that this hides true ages of 17 minutes when apps relapse.

### RF-2, RF-3 and RF-4
| Item | Where | Before (approved text) | After |
|---|---|---|---|
| RF-2 | ADR-0004, queue `maintenance` | "Totals for every finished day that has none yet … Raw events are deleted only when their day has its totals" | A day is finished when its row `totals_done` exists. It is written in the same transaction as the totals. Raw events are deleted only for such days |
| RF-2 | Architecture §6 | "adds up every finished day that has no totals yet" | The same rule: "that has no `totals_done` row" |
| RF-3 | ADR-0004, "Heartbeat and pauses" | "At start, a gap of over 30 seconds since then becomes a `worker_stop` row" | "When a worker takes the lock, a gap of over **10** seconds …" |
| RF-4 | ADR-0007, "Deadline" | "by the database clock … checks the deadline once more right after it has the lock" | The same, with the function named: `clock_timestamp()`, never `now()`. This also applies to reading the result |

### Gaps in approved texts that are closed in any case
Found while writing the tasks. None of them depends on RF-1 to RF-4. Only the row about an import uses another rule than the approved text; the others add what the texts leave open. The user accepted all six on 2026-12-29 (§9), and the architecture documents hold them now.

| Where | Gap | Rule used | Task |
|---|---|---|---|
| ADR-0004 and ADR-0005, `sync_pauses` | A killed worker leaves its `outage` row open, and an open row counts until now | The next worker ends such a row at the last heartbeat. A `rate_limit` row stays open until the stored time | T-158 |
| ADR-0004, "Heartbeat and pauses" | Does not say that a waiting worker must not write `worker_state`. If it did, it would hide a stop | Only the holder of the lock writes `worker_state` | T-038, T-158 |
| ADR-0007, table of locks | An import is one of "every other insert", with `FOR KEY SHARE`, so that it does not wait for a purge. But it changes the row of `instance_state` itself (next slot, status) | It takes `FOR NO KEY UPDATE` from the start. An import and a purge then wait for each other for a moment | T-060 |
| ADR-0007, table of locks | No row for a change of the interval, which changes `instance_state` itself. Without a check, a change that waits for "Delete all data" writes the old interval back (seen in a test on PostgreSQL 16) | It takes `FOR NO KEY UPDATE` and checks status and `data_generation` | T-103 |
| ADR-0007, "Every transaction takes this lock before any app row" | Says nothing about several app rows. A tick and a change of the interval then deadlock (seen in the same test) | Several app rows are locked in the order of their ID | T-047 |
| Architecture §6, `instance_state.status` | Names the values, but not who sets them | The first sign-in sets `onboarding`, the first import `active`, "Delete all data" `unconfigured` | T-029, T-060, T-109 |

### Decided part
The user decided the substance of these on 2026-12-24 in a question dialog (`openspec/changes/v1-scope-decisions/proposal.md` §2). The user accepted the wording on 2026-12-29 (§9), and the architecture documents hold it now.

| Where | Before (approved text) | After |
|---|---|---|
| Architecture §6, `sync_pauses` | "`kind` (worker_stop, outage, rate_limit)" | Also `outage_partial`: a test failed while `GET /rate_limit` answered. A row can change from `outage` to `outage_partial`, never back. Both are left out of the 15 minutes |
| Architecture §6, "Freshness metric" | "`freshness_checks`, and `freshness_passed` if every visible app passes" and "`freshness_passed_raw` counts the same without the exclusion" | These three stay as the strict and the raw value. Two more: `freshness_checks_in_limit` (checks with at most 10% of the apps failing or recovering, at least 1) and `freshness_healthy_passed` (those in which every healthy app passes). G3 is the second divided by the first |
| ADR-0003, "Session" | "Sign-out deletes the row." | "Sign-out deletes the row. 'Sign out everywhere' deletes all rows of `sessions` in one transaction, so every browser is refused at its next request. A notice cookie (`HttpOnly`, 60 seconds) lets the sign-in page confirm it" |
| ADR-0007, table of locks | No row for it | "Sign out everywhere" takes `FOR UPDATE` on `instance_state`, so a sign-in at the same moment is either finished before and ended too, or starts after and stays |
| Architecture §7, endpoints | "`DELETE /v1/session` — Sign out — FR-28" | Also `DELETE /v1/sessions`, "Sign out everywhere", FR-28 |

Shown to the user in plain words on 2026-12-29, as the coordinator reports. There is no answer yet, so all four are unconfirmed: how "10%" is rounded, when an app counts as failing, that the G3 value leaves out checks, and the page after a lost answer (A-SP9 to A-SP12 in `specs/requirements.md`).

## 3. Evidence for RF-1
**What was run.** A model in C++, written again on 2026-12-24 for this version. It is not product code and not in the repository. Each run lasts 5 simulated hours, with 4 workers for scheduled sync and 4 for quick retries (ADR-0004), 36% released tokens, 4 requests per sync (7 in one of ten), no `304`, and answers in 0.2 to 1 second. Half of the runs use timeouts of 15 seconds, half `502`. Half order the queue strictly, half queue only what the tokens can pay for. A failing app can fail at any of its requests; in half of the runs all failing apps fail at the same kind.

**Two values.** "True age" is the age of a healthy app minus the time GitHub or the worker was really down. It does **not** subtract a pause that DevBoard recorded although GitHub worked (a "false pause"). "Minus the recorded pauses" is what the metric uses.

**These are the worst values seen, not a proof.** Other seeds give slightly other values.

### Within the limit: at most 10% of the apps failing
1, 2, 5, 10, 11, 20, 50, 100 and 200 apps; intervals of 5, 10 and 15 minutes; failing apps spread at random or with neighbouring slots; failures of 3 to 120 minutes, 3 to 10 times in a row with 5 to 40 minutes between them; outages of 0.5 to 90 minutes. Seed sets 131000, 142000 and 153000, which were not used to choose the rules.

| Case | Runs | True age, worst | Over 15 | Minus the recorded pauses, worst | Over 15 | Runs with a false pause | Longest false pause | Most in one run |
|---|---|---|---|---|---|---|---|---|
| Normal running | 226,800 | 12.98 | 0 | 12.98 | 0 | 0 | 0.0 | 0.0 |
| 10% fail for 2 hours, then recover together | 453,600 | 13.31 | 0 | 13.31 | 0 | 2 | 0.7 | 0.7 |
| **Relapse:** the same 10% fail again and again | 3,628,800 | 13.60 | 0 | 13.51 | 0 | 26 | 1.3 | 1.3 |
| **Relapse:** another 10% each time | 806,400 | 13.52 | 0 | 13.41 | 0 | 15 | 1.3 | 1.3 |
| Full outage | 793,800 | 13.64 | 0 | 13.64 | 0 | 0 | 0.0 | 0.0 |
| Full outage while 10% fail | 793,800 | 13.61 | 0 | 13.60 | 0 | 60,184 | 1.3 | 1.4 |
| Full outage while 10% relapse | 793,800 | 13.70 | 0 | 13.70 | 0 | 58,976 | 1.3 | 1.5 |
| Partial outage | 617,400 | 13.60 | 0 | 13.60 | 0 | 0 | 0.0 | 0.0 |
| Partial outage while 10% fail | 617,400 | 13.53 | 0 | 13.53 | 0 | 18,243 | 1.3 | 1.3 |
| Partial outage while 10% relapse | 617,400 | 13.63 | 0 | 13.63 | 0 | 17,828 | 1.3 | 1.3 |
| **Total** | **9,349,200** | **13.70** | **0** | **13.70** | **0** | 155,274 | 1.3 | 1.5 |

| True age, worst, by number of apps | 1 | 2 | 5 | 10 | 20 | 50 | 100 | 200 |
|---|---|---|---|---|---|---|---|---|
| 5 minutes | 5.29 | 5.29 | 5.26 | 5.28 | 5.25 | 7.54 | 9.92 | 13.53 |
| 10 minutes | 9.28 | 9.26 | 9.30 | 9.28 | 9.26 | 9.73 | 10.18 | 13.61 |
| 15 minutes | 13.28 | 13.29 | 13.28 | 13.28 | 13.28 | 13.29 | 13.64 | 13.70 |

- **Without an outage** (5,115,600 runs) there were 43 runs with a false pause. No false pause hid a true age over 15 minutes (0 runs).
- **With an outage** a recorded pause can be up to about a minute longer than the outage, because it starts at the first failed attempt of an app that was broken before, or ends at the next test. The table counts these as false pauses too.
- **Apps that fail once are not healthy** until their next successful sync. If every app outside the failing 10% is counted anyway, the worst value was 14.36, with 0 runs over. With the recorded pauses instead of the real outage it was 14.90. With a used-up shared budget it was 25.46, because such an app then waits for its slot; healthy apps stayed at 13.91 (267,120 runs).
- **Repaired apps** were synced again after at most 12.3 minutes when all failed for 2 hours and recovered together. In the relapse cases it was up to 13.5 minutes, when the many retries had used up the shared budget.

### Relapse in detail
| Setting | Group | Runs | True age, worst | Minus the pauses, worst | Over 15 | Runs with a false pause | Longest |
|---|---|---|---|---|---|---|---|
| 5 minutes | the same | 1,209,600 | 13.27 | 13.27 | 0 | 8 | 1.3 |
| 5 minutes | another | 268,800 | 13.25 | 13.25 | 0 | 6 | 1.3 |
| 10 minutes | the same | 1,209,600 | 13.50 | 13.36 | 0 | 11 | 1.3 |
| 10 minutes | another | 268,800 | 13.25 | 13.25 | 0 | 7 | 1.3 |
| 15 minutes | the same | 1,209,600 | 13.60 | 13.51 | 0 | 7 | 1.3 |
| 15 minutes | another | 268,800 | 13.52 | 13.41 | 0 | 2 | 1.2 |

### Attempts to break the rules
Each line has all three intervals.

| Scenario, 200 apps with 20 failing unless noted | Runs | True age, worst | Over 15 | Minus the pauses, worst | Over 15 | Runs with a false pause | Longest |
|---|---|---|---|---|---|---|---|
| Each failing app fails and recovers at its own random times | 12,000 | 12.98 | 0 | 12.98 | 0 | 0 | 0.0 |
| One more app fails every minute | 9,000 | 13.12 | 0 | 13.12 | 0 | 0 | 0.0 |
| Each app fails exactly at its slot | 9,000 | 13.02 | 0 | 13.02 | 0 | 0 | 0.0 |
| Relapse during a full outage of 1 to 45 minutes | 18,000 | 13.49 | 0 | 13.49 | 0 | 2,330 | 0.6 |
| Relapse during a partial outage | 18,000 | 13.52 | 0 | 13.52 | 0 | 886 | 1.3 |
| Worker stops for 20 s, 1, 3 or 10 minutes during a relapse | 12,000 | 13.46 | 0 | 13.46 | 0 | 0 | 0.0 |
| Worker restarts every 10 minutes during a relapse | 3,000 | 13.24 | 0 | 13.24 | 0 | 0 | 0.0 |
| Worker restarts during an outage | 3,000 | 13.32 | 0 | 13.28 | 0 | 400 | 0.4 |
| 20 apps added during a relapse | 3,000 | 13.01 | 0 | 13.01 | 0 | 0 | 0.0 |
| 50 apps hidden, and shown again together | 3,000 | 13.10 | 0 | 13.10 | 0 | 0 | 0.0 |
| Relapse, and 0.1% of all requests fail | 3,000 | 13.11 | 0 | 13.11 | 0 | 1 | 0.6 |
| Relapse, and 0.5% of all requests fail | 3,000 | 13.12 | 0 | 13.12 | 0 | 0 | 0.0 |
| Relapse, and 1% of all requests fail | 3,000 | 13.06 | 0 | 13.06 | 0 | 0 | 0.0 |
| Relapse with a used-up shared budget | 3,000 | 13.86 | 0 | 13.86 | 0 | 1 | 0.6 |
| 20 apps with neighbouring slots fail with the same request | 3,000 | 13.31 | 0 | 13.31 | 0 | 0 | 0.0 |
| 2 apps, one relapsing, and a full outage | 18,000 | 13.29 | 0 | 13.29 | 0 | 493 | 0.2 |
| 1 app, relapsing, and a full outage | 18,000 | 13.08 | 0 | 13.03 | 0 | 551 | 0.2 |
| **Answers 10 times slower (6 s on average)** | 3,000 | 24.80 | 3,000 | 24.80 | 3,000 | 0 | 0.0 |

- **The last line breaks the limit.** It is a limit of 4 workers, not of these rules: without any failing app the worst value was the same 24 minutes. With 200 apps, by average answer:

  | Average answer | Without an outage | With a GitHub outage |
  |---|---|---|
  | 2.4 s | holds | holds: 0 runs over, worst 14.38 |
  | 3.0 s | holds | **7 of 144,000 runs over, worst 15.43** |
  | 3.6 s | passes 15 minutes | passes 15 minutes |

  The figures of the last column for 2.4 and 3.0 seconds are from the independent gate review of 2026-12-24, with the same model. T-055 prints these cases without a limit.

### Compared with other rules
20 of 200 apps: broken for 2 hours, relapsing 5 times (random and neighbouring slots), and relapsing with a full outage; and 1 broken app with a full outage.

| Rules (3,600 runs per cell) | True age, 15-minute setting | True age, 5-minute setting | Runs with a false pause, both | Longest |
|---|---|---|---|---|
| ADR-0004 and ADR-0005 as approved | **18.08**, 1,013 over | **20.88**, 1,762 over | 700 | 2.5 |
| **Proposed** | 13.31 | 13.14 | 409 | 0.2 |
| Test apps: "not tested for the longest time" (last draft) | **17.29**, 1,144 over | **17.45**, 1,072 over | 3,144 | 4.8 |
| Test apps: "synced most recently" | **32.79**, 29 over | **32.27**, 32 over | 482 | 4.0 |
| 1 test app | **17.60**, 120 over | **16.72**, 38 over | 5,652 | 1.0 |
| 3 random test apps at once | 14.26 | 13.27 | 469 | 1.0 |
| 5 random test apps at once | 13.34 | 13.90 | 408 | 0.2 |
| Order by `next_sync_at` (no new column) | **20.32**, 224 over | **15.92**, 203 over | 406 | 0.2 |
| Order by `last_synced_at` (no new column) | 13.54 | **15.52**, 99 over | 419 | 0.2 |
| Without own workers and budget for quick retries | 13.91 | 13.67 | 432 | 0.3 |
| Timeouts repeated inside a sync | **16.06**, 401 over | **15.41**, 150 over | 757 | 0.9 |
| Without `GET /rate_limit` when fewer than 2 healthy apps are left | **123.41**, 10 over | 13.14 | 419 | 111.6 |

- **Test apps:** both fixed orders ask the same broken apps again and again. "Synced most recently" was better on average and much worse in the worst case. Random choice has no such pattern and is simple to test with a seeded source.
- **2 test apps, then 3 more:** with 3 at once, one of 6.2 million runs reached a true age of 15.20, hidden by two false pauses (seed set 72000). With 5 at once false pauses almost vanished, but the extra requests took tokens from healthy apps: the worst value was 14.92 within the limit (seed sets 91000 to 113000), and 30 of 200 failing apps passed 15. Two steps cost 2 requests in most cases and still ask 5 apps before a pause. The price: a real outage is noticed up to 15 seconds later. The recorded pause still starts at the first failed attempt.
- **Own workers and budget for quick retries** are not needed for the limit. They give a second lane, so a healthy app that fails once does not wait until it is over 20 minutes old.

### Beyond the limit: best effort, no promise
| Failing, of 200 (800 runs per cell) | True age, 15-minute setting | True age, 5-minute setting | Minus the pauses, worst | Runs with a false pause, both | Longest |
|---|---|---|---|---|---|
| 20, fail and stay broken | 12.60 | 12.93 | 12.93 | 0 | 0.0 |
| 20, relapse 5 times | 12.65 | 13.10 | 13.10 | 0 | 0.0 |
| 25, fail and stay broken | 12.76 | 13.01 | 13.01 | 0 | 0.0 |
| 25, relapse 5 times | 13.01 | 13.12 | 13.12 | 0 | 0.0 |
| 30, fail and stay broken | 12.80 | 13.02 | 13.02 | 0 | 0.0 |
| 30, relapse 5 times | 13.25 | 13.45 | 13.45 | 0 | 0.0 |
| 40, fail and stay broken | 12.82 | 13.13 | 13.13 | 1 | 0.7 |
| 40, relapse 5 times | 13.56 | 14.18 | 14.18 | 6 | 1.3 |
| 60, fail and stay broken | 13.96 | 14.05 | 14.03 | 29 | 1.3 |
| 60, relapse 5 times | 15.00 | **15.89**, 46 over | 15.89 | 131 | 1.3 |
| 100, fail and stay broken | **18.13**, 68 over | **18.04**, 72 over | 16.10 | 571 | 2.0 |
| 100, relapse 5 times | **19.42**, 171 over | **20.23**, 337 over | 17.95 | 816 | 3.6 |

### Random failures: what the G3 value hides
All requests fail at random with the given chance for 4 hours. 120 runs per line.

| Requests that fail | Apps | True age of a healthy app, worst | Left out of G3 | G3 value | Strict value | Recorded pauses, of 300 minutes |
|---|---|---|---|---|---|---|
| 5%, `502` | 5 | 12.19 | 0% | 100% | 100.0% | 0.0 |
| 5%, timeouts | 5 | 12.54 | 1% | 100% | 95.5% | 0.0 |
| 10%, `502` | 5 | 12.21 | 0% | 100% | 100.0% | 0.0 |
| 10%, timeouts | 5 | 13.31 | 10% | 100% | 80.5% | 0.0 |
| 30%, `502` | 5 | 12.92 | 0% | 100% | 97.7% | 0.1 |
| 30%, timeouts | 5 | 18.40 | 91% | 100% | 5.9% | 28.4 |
| 5%, `502` | 50 | 12.22 | 0% | 100% | 100.0% | 0.0 |
| 5%, timeouts | 50 | 12.57 | 2% | 100% | 65.0% | 0.0 |
| 10%, `502` | 50 | 12.29 | 0% | 100% | 100.0% | 0.0 |
| 10%, timeouts | 50 | 13.34 | 68% | 100% | 9.4% | 0.0 |
| 30%, `502` | 50 | 13.20 | 0% | 100% | 73.6% | 0.2 |
| 30%, timeouts | 50 | 13.83 | 99% | 100% | 1.7% | 3.3 |
| 5%, `502` | 200 | 13.18 | 0% | 100% | 100.0% | 0.0 |
| 5%, timeouts | 200 | 12.75 | 20% | 100% | 12.6% | 0.0 |
| 10%, `502` | 200 | 14.07 | 0% | 100% | 99.7% | 0.0 |
| 10%, timeouts | 200 | 13.24 | 93% | 100% | 1.7% | 0.0 |
| 30%, `502` | 200 | 17.07 | 0% | 52% | 5.9% | 0.6 |
| 30%, timeouts | 200 | 17.68 | 99% | 100% | 1.7% | 9.9 |

- **Yes, the metric can hide real lateness.** Most of it is hidden by not counting failing apps, not by the recorded pauses.
- **If 30% of all requests fail, healthy apps can pass 15 minutes** although fewer than 10% of the apps are failing at any moment (`502`, 200 apps). Every app is hit here, not 10% of them, but FR-23 as worded covers the case, so it is a gap that no rule of this proposal closes.
- `502` is retried twice inside a sync and does much less harm than a timeout, which is not retried.
- So the documented query always prints four values side by side: G3, the share it leaves out, the strict and the raw value (R-043).

### What stays open
- **1 app, or 2 apps of which one is failing, and a partial outage:** DevBoard cannot tell it from a broken repository, so it records no pause. The app counts as failing. With 1 app, its age minus an outage of 10 minutes was at most 14.1, minus one of 30 minutes 18.1. The strict value counts the time as late.
- **All apps of an instance with 2, 3 or 5 apps broken** while GitHub works: this looks like a partial outage. In 462, 492 and 496 of 800 runs the breaker was still open at the end. Row 4 then shows "Sync failed" after 30 minutes. The G3 and the strict value leave the time out; the raw value counts it.
- **Not in the model:** webhooks, manual refreshes, imports, GraphQL cost, `304` answers, token and installation requests, background reads, and pauses after a rate-limit answer. Rows 4, 7 and 8 are reasoned, not measured; for row 7 the case "shared budget used up" was run.
- **More requests:** a failed sync costs 2 test requests, seldom 5, and an open breaker 5 every 30 seconds. The 50% cap still holds, because every request reserves its cost first.

## 4. Impact
| Area | Affected? | Details |
|---|---|---|
| PRD / product scope | no | The PRD already holds the decisions of 2026-12-24 (`v1-scope-decisions`). RF-1 to RF-4 change no PRD text |
| UX / design system | small | Existing texts and states are used. Row 4 shows the sync error state in a new case. `ux-spec.md` S0 names the notice cookie |
| Architecture / ADRs | yes | ADR-0003, ADR-0004, ADR-0005, ADR-0007 and architecture §6 and §7, in the sentences of §2 |
| Requirements / specs | yes | R-031 to R-033, R-039, R-040, R-042, R-043, R-046; `specs/plan.md` §8; the tasks listed below |
| Data / migrations | yes | `sync_pauses.kind` gets `outage_partial` and `usage_daily_stats` two metric names (T-025, T-026, decided part). `apps` gets the columns `last_attempt_at` (RF-1) and `last_full_sync_at` in one small migration (T-156, blocked). `totals_done` in its own small migration (T-114, blocked). No new table. `last_full_sync_at` is needed even without RF-1: ADR-0005 asks for a full pass every 24 hours, and no table says when the last one was. The full list is in `specs/plan.md` §4. No existing data, because nothing is deployed |
| Security / privacy | yes | RF-4 makes "`not_completed` is final" safer. "Sign out everywhere" closes a gap after a lost device |
| Standards | no | None changed |

**Tasks that must not start before the decision on their item is recorded in §9.** `specs/tasks.md` marks them `blocked`. Tasks that depend on them wait too.

| Item | Tasks that must not start |
|---|---|
| RF-1 | T-044, T-046, T-047, T-053, T-055, T-150, T-153, T-156, T-157 |
| RF-2 | T-114 |
| RF-3 | T-039, T-056 |
| RF-4 | T-109, T-110 |

- T-026 and T-043 are not in the list: the parts of them that depended on RF-2 and RF-1 are in T-114 and T-153.
- T-088 and T-089 left the list: they no longer test a rule of RF-1. They still wait, because they depend on tasks in the list.
- The decided part blocks no task. The gaps that are closed in any case (§2) block none either. Some of their tasks wait for other reasons.

## 5. Route
Re-enter the workflow at: **architecture**, for the sentences in §2, once the user has decided.
Reason: the ADRs are the earliest approved documents that change.

Until then, the approved ADR texts stay as they are. The specification follows the proposed rules, so that the next stage has one consistent set.

**If the user rejects an item**, its requirement and tasks return to the ADR text:
- RF-1: T-156 keeps only `last_full_sync_at`. The limit of FR-23 is then not met with 10% of the apps failing, and a partial outage is not left out reliably. Both contradict the decisions of 2026-12-24, so another rule would be needed.
- RF-2: raw events can be deleted before they are added up.
- RF-3: the threshold goes back to 30 seconds. Rolling restarts are not recorded, and the metric counts them as late. Two rules stay, because no ADR covers them (§2, gaps): the next worker ends open pause rows of a killed one, otherwise an open row would hide all later delays, and only the holder of the lock writes `worker_state` (T-158).
- RF-4: only the function name is open. The test "a wait behind a lock" would fail with `now()`.

## 6. Acceptance criteria
The full set is in `specs/requirements.md`, R-032, R-033, R-039, R-040, R-042, R-043 and R-046.

```gherkin
Scenario: Up to 10% of the apps fail and then recover together
  Given 200 apps, of which 20 fail every sync for 60 minutes, and a working GitHub
  When they all recover in the same moment
  Then no healthy app gets older than 15 minutes, while they fail and after they recover

Scenario: The same apps fail again and again
  Given 200 apps, of which the same 20 fail together for 20 minutes and work for 20 minutes, 5 times in a row
  Then the true age of every healthy app stays at 15 minutes or less, without subtracting any pause

Scenario: One type of request fails for every app
  Given 50 apps, and every issues request fails for 10 minutes
  Then one `outage_partial` row is recorded, and every app's age minus 10 minutes stays at 15 minutes or less

Scenario: A failure counts only after the test
  Given an app's request fails after its retries
  When one of up to 5 other healthy apps answers the same kind of request
  Then the breaker stays closed and the failure counts for the app
  When none of them answers
  Then the breaker opens and no failure counts

Scenario: Every app of a small instance is broken
  Given 3 apps that all fail, and `GET /rate_limit` answers
  Then after 30 minutes all 3 show "Sync failed"

Scenario: A missing total is not hidden
  Given a day with freshness rows and raw events but no `totals_done` row
  When `maintenance` runs
  Then the totals are written before any raw event of that day is deleted

Scenario: A rolling restart is recorded
  Given a rolling restart with a gap of 15 to 20 seconds
  Then one `worker_stop` row covers it

Scenario: The deadline is checked with the wall clock
  Given a deletion that waits for its lock until after its deadline
  Then it is refused and nothing is deleted
```

## 7. Tasks (draft)
- [x] User decides on RF-1 to RF-4, with A-SP2
- [x] User reviews the wording of the decided part
- [ ] User decides on A-SP9 to A-SP12
- [x] After acceptance: update the sentences of RF-1 to RF-4 in the ADRs and in architecture §6
- [x] The sentences of the "Decided part" and of the six gaps in ADR-0003 and architecture §6 and §7, after the review of the wording
- [ ] T-055 repeats the tables of §3 with the real code. If a run within 10% passes 15 minutes: stop and report

## 8. Risks & rollback
- **RF-1:** the model may be wrong in a way that only the real code shows. T-055 comes before any feature that depends on sync, so a mistake shows early.
- **RF-1:** if one part of GitHub fails for hours, all sync pauses for hours. Today every sync would fail in that case too, because each sync needs all its parts.
- **RF-1, a way out for the owner:** "Refresh" on one app, or "Refresh all", tries again at once while no outage is recorded. During a recorded outage it fails at once and says so, and DevBoard tests every 30 seconds by itself. A broken app can also be hidden.
- **RF-3:** more `worker_stop` rows, one per update of DevBoard.
- **Rollback:** each item can be reverted alone. The limits are constants, and the metric rows can be ignored.

## 9. Decision
| Approver | Decision | Date |
|---|---|---|
| User | **RF-1:** accepted. Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **RF-2:** accepted. Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **RF-3:** accepted (includes A-SP2). Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **RF-4:** accepted. Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **Gaps closed in any case** (§2, six rows): accepted. Source: second question dialog, answer "Accept all six" | 2026-12-29 |
| User | **Wording of the decided part** (§2, five rows): accepted. A-SP9 to A-SP12 were not asked. Source: second question dialog, answer "Accept both" | 2026-12-29 |
| User | **RF-2, clearer sentence:** "The totals of a day are complete when its row `totals_done` exists" replaces "A day is finished when …". Source: the same answer | 2026-12-29 |
| User | **A-SP1:** a partial GitHub outage is left out like a full one, the true age is always shown, and the time is stored separately. Decided in substance; wording to be reviewed. Source: question dialog, passed on by the coordinator | 2026-12-24 |
| Orchestrator | **No approval recorded.** No approval command was run | None |
