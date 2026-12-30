# ADR-0005: GitHub sync strategy and rate-limit budget

| Field | Value |
|---|---|
| Status | Proposed. Takes effect when the `architecture_approved` gate passes |
| Date | 2026-12-23 |
| Amended | 2026-12-29, accepted by the user: RF-1, E-1 (`openspec/changes/outage-and-lifecycle-rules`, `openspec/changes/document-gaps-m0`). Later on the same day, also accepted by the user (question dialog, 2026-12-29): `outage_partial` and the outage rows of a killed worker (`openspec/changes/outage-and-lifecycle-rules`), and the start of the full pass (`openspec/changes/decisions-2026-12-29`). Then accepted with the answer "ok": H (in part, see the proposal), I, J, K, N, O, P, R, S, T, U, W and X (`openspec/changes/open-questions-2026-12-29`). Then accepted with the answer "yes": H corrected, and when the first response of the owner is certain (`openspec/changes/open-questions-2026-12-29`) |
| Deciders | Architecture stage (BMAD architect role, autopilot). The user chose the star-history source on 2026-12-23. The DevBoard maintainer can revise the rest |

## Context
Targets: import 100 repositories in under 2 minutes, refresh one app in under 30 s, keep every app at most 15 minutes old, and use at most 50% of the hourly primary limit (NFR-3, FR-23, FR-24, FR-27). Unchanged data must return `304` and cost no budget (FR-23).

Facts from GitHub's documentation:

- An installation gets 5,000 REST requests per hour, and another 50 per repository once it has more than 20, up to 12,500. GraphQL has a separate limit with the same numbers, counted in points.
- An authorised conditional `GET` that returns `304` does not count against the primary limit.
- Secondary limits: 100 concurrent requests, 900 REST points per minute, 2,000 GraphQL points per minute.
- GitHub recommends serial requests, and says that continuing while limited can get an integration banned.

## Options considered

| Option | Pros | Cons |
|---|---|---|
| A. REST only | `304` everywhere | Import needs many calls per repository |
| B. GraphQL only | Few calls | No conditional requests, so unchanged data always costs points. Fails FR-23 |
| **C. REST probes to detect change, GraphQL and blobs to fetch it** | Unchanged apps cost nothing. Changed apps need few calls | Two API styles to maintain |
| D. Webhooks only | Nearly no polling | GitHub does not redeliver failures automatically, and webhooks are optional (FR-25) |

## Decision
We will use option C, with webhooks as an accelerator.

### Scheduled sync of one app
1. **Probe** with `If-None-Match` or `If-Modified-Since`, three or four requests:
   - `GET /repos/{owner}/{repo}`: metadata, pushes, archive state.
   - `GET /repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1`: any issue or PR change.
   - `GET /repos/{owner}/{repo}/releases?per_page=10`: releases.
   - `GET /repos/{owner}/{repo}/milestones?state=open&per_page=100`: title, due date, and open and closed issue counts. Only for apps whose roadmap comes from milestones, or that have no roadmap file, so a first milestone is noticed too (FR-12).
2. **All `304`:** set `last_synced_at` to the time this sync started, and stop.
3. **Changed parts only:**
   - *Milestones:* read again whenever the milestone, issues or push probe changed.
   - *Pushes:* GraphQL reads the default branch commit, its total commit count, and `oid` plus `byteSize` for the ten known file paths. A file is downloaded with `GET /git/blobs/{sha}` only if its `oid` changed and it is at most 1 MB.
   - *Issues and PRs:* GraphQL reads items updated since the limit described in "Up to where issues and pull requests are read", with the first 20 comments, the owner's reviews (`reviews(author:)`) and the latest ready-for-review event. If an item has more comments, up to 5 more pages are read until the first response of the owner is certain. A comment of the owner is certain, because comments come oldest first. A review is certain only once the comments that were read reach its time.
4. **Store** everything for the app in one transaction, guarded by `sync_generation` and by the start time (ADR-0004, ADR-0007). `last_synced_at` is the start time, taken from the database clock, so the age never looks better than the data is.

**Up to where issues and pull requests are read.** Issues can be filtered by "updated at or after". Pull requests can only be sorted by their last update, so they are read newest first until the first one that is older than the limit.
1. The limit is `last_synced_at` minus 10 minutes. Empty means: read all open items. `last_synced_at` is taken before the first request whose answer is stored.
2. All pages up to the limit are read. A missing page, or an answer with errors, makes the sync fail, and nothing is stored.
3. Items are read in every state, so a closed item is noticed. Reading one twice changes nothing.
4. The issues probe returns the item that changed last. If that item is newer than the limit and the read did not return it in at least that version, the new validator is not stored. The next sync then reads again.
5. The daily full pass ignores the limit as well as the validators and reads all open items.
6. An item that is open in DevBoard, but missing from that complete list, is read by its number. If GitHub no longer has it in this repository, it is deleted.

The 10 minutes are a choice that covers different clocks. They are not a measured value.

**Renamed and transferred repositories.** GitHub answers `301` for a renamed repository, and the gateway follows it within `api.github.com`. The sync then compares the returned `id` with `github_repo_id`. If it is the same, the new owner and name are stored. If it differs, because another repository now uses the old name, or if the answer is `404`, the result is discarded and `installation-reconcile` runs. Both count as a failure of the app. Only the `404` is an access error, which shows at once (`architecture.md` §6). That job lists repositories with their IDs, so it finds the new name or confirms that access is gone. `GET /repositories/{id}` would be shorter, but it is not in GitHub's documentation or OpenAPI description, so DevBoard does not build this path itself.

**When an app is due.** The period is 80% of the interval: 12 minutes for the default 15. Each app has a fixed slot inside the period, so syncs are spread evenly and stay spread, whatever happened before.

- At import the app gets the next number *n* from a counter. Its slot is the fraction of *n* × 0.618034, a sequence that fills the period evenly for any number of apps. It is stored as `sync_slot`.
- After every sync, of any kind: `next_sync_at` = the first slot after the sync ended, but never later than one period after it started.
- A change of the interval recalculates `next_sync_at` for all apps with the same rule.

An app is therefore synced again at most one period after its last sync, plus the wait for the tick (up to 1 minute) and for a free worker. A fixed delay after the last sync does not work: an import or "Refresh all" gives all apps the same age, they fall due together, and with 200 apps the oldest reached 21.4 minutes in the simulation.

Once every 24 hours, counted from the start of the last full pass (`apps.last_full_sync_at`), an app's scheduled sync ignores the validators and the limit for issues and pull requests. This daily full pass repairs anything a probe missed. It runs in the app's own slot and costs what the table below already assumes, a sync with no `304`.

The known paths are `.devboard.yml`, `ROADMAP.md`, `docs/roadmap.md`, `docs/product/roadmap.md`, `docs/product/prd.md`, `docs/ux/user-journeys.md`, `docs/design/ux-spec.md`, `workflow/state.json`, `package.json` and `pyproject.toml`.

### Import
- **Phase 1** (measured by FR-3 and G1): list the granted repositories, read metadata and file IDs by GraphQL in batches of 10, download the files, and read releases, open milestones, and open issues and PRs. The app is then usable.
- **Phase 2** (background): `app-enrich` and `star-backfill`.
- **Estimate for 100 repositories in phase 1:** about 2 list requests, 400 blobs (4 files each) and 110 GraphQL calls. At the 600 requests per minute that the gateway allows, that is about 51 s. This is a calculation and has not been measured. A load test with a fake GitHub server must confirm it.

### Request gateway
All GitHub traffic from the worker goes through one module, `platform/github/gateway.ts`.

- **Budget:** `rate_limit_state` has one row for REST and one for GraphQL. A call first reserves its cost with an atomic `UPDATE … WHERE used + cost <= cap`. After the response, the larger of our count and the `x-ratelimit-used` header is kept, because GitHub says header values vary by region.
- **Even release.** Two kinds of background work are paid with tokens that are released steadily over the hour: scheduled sync 36% of the limit per hour, star history 5%. Each bucket in `rate_limit_state` holds at most 2 minutes' worth. A request takes a token from its bucket and also needs room under its cap.
- **Guaranteed share.** Scheduled sync must not lose its budget to webhooks or refreshes. All other work therefore has to leave a reserve free: the scheduled tokens in the bucket plus those still to be released before the hour resets. Each of its requests may start only if `used + cost + reserve` stays within its cap: star history 44% of the limit, webhook sync and `app-enrich` 47%, import and manual 50%. The reserve is about 37% at the start of an hour and shrinks to 1%. Scheduled sync itself needs only a token and `used + cost` within 50%.
- **`installation-reconcile`** (1 request plus 1 per 100 repositories) is paid from the shared part with the cap of import and manual work, 50%. If there is no room, it uses scheduled tokens, so a revoked access is never held up by other work. At one run per interval that is 12 requests an hour with 200 apps, 36 at the 5-minute setting, or 0.3% of the limit. No new share is added: the total stays 36% scheduled, 5% star history and the rest shared, with 50% as the cap for everything.
- **No room.** A webhook sync ends without a retry; the app's next slot is at most one period away. A sync without room is no attempt, so `apps.last_attempt_at` does not change and the app keeps its place. A manual or import item stays waiting, and the reason and expected time are stored for S6. The tick starts it when there is room.
- **A `304` costs nothing.** GitHub does not count it, so the gateway returns the reserved request and the token. The freshness calculation does not rely on this.
- **Pace:** at most 600 requests per minute in total. At most 8 at once for import, webhook and manual work, and 4 for scheduled work. This is above GitHub's "serial" advice and far below its limit of 100. It is needed for the 2-minute import.
- **Backoff:** after a secondary-limit response, no request leaves until `retry-after`, or until the reset time, or for 60 s, doubling each time. The time is stored, so a restart does not forget it. When it is over, the tick runs at once. The gateway also keeps it in memory, so "Delete all data" does not lift it.
- **Timeouts:** 15 s per request. Up to 2 retries with exponential backoff and jitter, only for reads and only after a network error, `502`, `503` or `504`.
- **Circuit breaker.** It must open for an outage of GitHub, not for a few broken repositories.
  - *Suspicion:* one sync request that still fails with a network error, a timeout or a `5xx` after its own retries. Nothing is counted. A timeout is not retried inside a sync. Contributors, star history, npm and PyPI are not sync requests, so their failures start no test.
  - *Test:* the **same kind of request** to **2 other healthy apps at the same time**, and only if neither answers to **3 more**, without retries, chosen **at random**. One answer keeps the breaker closed. If there is no other healthy app, `GET /rate_limit` is asked. It is also asked if there are only two healthy apps, the one that failed counted if it was healthy until then, and no test request gets an answer. An answer then keeps the breaker closed, and each app counts its own failures. The choice is random, because a fixed order asks the same broken apps again when they relapse, and DevBoard would then pause although GitHub works.
  - *Several failures at once:* those of the same kind of request that arrive while a test runs share it.
  - *A test that cannot be made:* if nobody answers and a test request could not be sent, or the healthy apps cannot be read, nothing was learned about GitHub. The breaker stays closed, and the sync ends without a failure and without an attempt.
  - *When a failure counts:* the failing sync waits for the test. Its failure counts only if the test got an answer. A sync that a pause ends counts as no failure and no attempt.
  - *Open:* if the test fails, all sync pauses for 30 seconds, and then the test is repeated, with up to 5 apps at once. The pause is always 30 seconds and does not grow. When a test succeeds, sync resumes and the tick runs at once. While the breaker is open and fewer than 3 healthy apps are left, an answer of `GET /rate_limit` also closes it, except for a pause that a request without a repository opened. An open breaker stops only sync. `installation-reconcile` goes on, because only this job can find the permissions correct again (ADR-0002).
  - *A partial outage that lasts:* after 30 minutes every visible app shows the sync error state (`architecture.md` §6), an app that was never synced only while the pause lasts. The pause and the tests go on.
  - *Who pays for the tests:* the shared budget with the cap of 50%, and scheduled tokens if it has no room, like `installation-reconcile`. `GET /rate_limit` costs nothing. If all 50% are used during an outage, no test can leave until GitHub's hour resets, and the pause lasts at least until then.
  - *Requests without a repository* (installation, token, repository list): the same request is repeated once as the test, and only an answer to it ends the pause. They never count as a failure of an app.
  - *A refused token:* if GitHub answers `401` to the request for a token, or to a request with one, it refuses DevBoard and not a repository. This does not count as a failure of an app.
  - An app with 3 or more consecutive failures gets one attempt per sync, without retries, so broken repositories do not occupy the workers.
- **Pauses.** During a backoff or an open circuit breaker:
  - Running scheduled syncs end without storing anything. Their apps stay due, their failure count does not change, and they keep their place in the order of the tick: the app whose last attempt started longest ago goes first (`apps.last_attempt_at`). The steps of 1, 2, 4 and 8 minutes in ADR-0004 are only for a failure of one app.
  - Import items wait. A manual refresh waits during a backoff, and fails at once with the code `github_unavailable` during an outage.
  - The gateway stores the pause in `sync_pauses`: `outage` from the first failed attempt to the first success, `outage_partial` for the same time if a test failed while `GET /rate_limit` answered, `rate_limit` from the response to the time GitHub allows the next request. A row can change from `outage` to `outage_partial`, never back. The end stays empty while the pause lasts. The next worker ends an outage row that a killed one left open (ADR-0004). A delay caused only by DevBoard's own 50% budget is not a pause and is not stored.
  - The UI keeps showing cached data with its true age. The stale banner depends on the age alone: it appears when data is more than 30 minutes old (FR-26), not when a pause starts.
- **Redirects** are followed only to `api.github.com`.
- **Version:** `X-GitHub-Api-Version: 2026-03-10`. Version `2022-11-28` ends on 2028-03-10.

### Hourly cost at the default interval
An app is synced once per period, so 5 times an hour at 15 minutes. The table assumes the worst case: every app uses all four probes and no probe returns `304`.

| Visible apps | Hourly limit (low estimate) | 50% cap | Probes per hour | Share of limit | Released to scheduled sync (36%) |
|---|---|---|---|---|---|
| 50 | 6,500 | 3,250 | 50 × 4 × 5 = 1,000 | 15% | 2,340 |
| 100 | 9,000 | 4,500 | 2,000 | 22% | 3,240 |
| 200 | 12,500 | 6,250 | 4,000 | 32% | 4,500 |

The low estimate counts only repositories above the first 20. Validators may stop matching when the hourly installation token changes; the documentation does not say, and it is unverified. The table and the simulation therefore assume no `304` at all.

**Other work at the start of an hour**, when the reserve is largest: import and manual refresh have 12.8% of the limit. That is 1,152 requests with 100 apps, against about 402 for their import, and 1,600 with 200 apps, against 800 for a "Refresh all". Anything above that waits and continues as the reserve shrinks.

### Freshness simulation
> **Note of 2026-12-29.** This section and the stop tests below describe the rules of 2026-12-23. The rules for the breaker, for quick retries and for the order of the tick changed with RF-1. Their evidence, with failing apps, relapses and partial outages, is in `openspec/changes/outage-and-lifecycle-rules/proposal.md` §3: within 10% failing apps no healthy app got older than 13.7 minutes in the model. T-055 repeats the cases with the real code.

The rules of that day were simulated on 2026-12-23 with a script that is not part of the repository. It uses four probes, no `304`, three extra requests in one sync of ten, 0.2 to 1 s per request, 4 scheduled and 4 other workers, and 10 random seeds of 5 hours each. The same script gives 16.3, 18.3 and 21.4 minutes for the earlier rule, which matches the gate review. The table shows the **oldest age any app reached, in minutes**.

| Situation | 15 min: 1 app | 50 | 100 | 200 | 5 min: 1 app | 50 | 100 | 200 |
|---|---|---|---|---|---|---|---|---|
| After an import | 12.2 | 12.5 | 12.9 | 13.1 | 4.2 | 7.0 | 9.1 | 12.8 |
| After "Refresh all" | 12.2 | 12.9 | 13.1 | 13.1 | 4.2 | 7.0 | 9.2 | 12.2 |
| "Refresh all" three times in 6 minutes | 12.2 | 12.9 | 13.0 | 13.1 | 4.4 | 6.2 | 9.0 | 12.2 |
| "Refresh all" with two thirds of the slots empty after purges | 12.2 | 13.1 | 13.1 | 13.0 | 4.8 | 6.9 | 9.0 | 12.2 |
| "Refresh all" with slow answers, 1 to 3 s | 12.4 | 13.2 | 13.2 | 13.2 | 4.4 | 7.0 | 9.0 | 12.4 |
| Star backfill running | 12.2 | 12.2 | 12.2 | 12.3 | 4.2 | 7.0 | 9.1 | 12.7 |
| 120 webhooks a minute, "Refresh all" every 5 minutes and star backfill, together | 0.4 | 13.0 | 13.2 | 13.1 | 0.6 | 6.9 | 9.1 | 12.8 |
| Interval changed to the other setting | 12.2 | 12.2 | 12.2 | 12.3 | 12.2 | 13.1 | 13.1 | 13.2 |
| Worker down for 1 minute | 13.1 | 14.2 | 14.0 | 14.1 | 6.1 | 8.0 | 9.9 | 14.0 |
| Budget or rate-limit pause of 1 minute | 12.2 | 13.1 | 13.1 | 13.2 | 5.1 | 7.0 | 9.5 | 13.1 |
| Worker down for 2 minutes | 14.1 | **15.2** | **15.0** | **15.1** | 7.1 | 9.0 | 10.9 | **15.0** |
| Pause of 3 minutes | 14.2 | **15.1** | **15.1** | **15.2** | 7.1 | 9.0 | 11.5 | **15.1** |
| Worker down for 10 minutes | **22.1** | **23.2** | **23.0** | **23.1** | **15.1** | **17.0** | **18.9** | **23.0** |
| Pause of 10 minutes | **21.2** | **22.1** | **22.1** | **22.2** | 14.1 | **16.0** | **18.5** | **22.1** |

Total use never passed 50% of the limit. The 10-minute setting was run too and gave at most 14.0 minutes, except after stops of 2 minutes or more, where it reached 15.0 to 23.0 minutes with 200 apps.

**Bold cases reach or pass 15 minutes.** They need a stop of about 2 minutes or more. No schedule can avoid that while nothing may run, and FR-27 forbids requests during a rate-limit pause. The user decided on 2026-12-23 to exclude such a stop from the 15 minutes in NFR-3 and FR-23 (Q-6 in `architecture.md` §10; wording review pending); NFR-9 asks only for cached data during an outage, and FR-26 warns after 30 minutes. DevBoard then shows the true age, and the oldest apps go first afterwards. A normal upgrade stops sync for about 20 seconds (ADR-0004).

**At the 5-minute setting** a full miss of all validators would need 12,000 requests an hour for 200 apps, and 4,500 are released. The oldest app goes first, so each app is synced about every 10.7 minutes: slower than the owner asked for, inside the 15-minute target, and visible in S6.

**The stop tests of FR-23.** FR-23 asks that the age minus the length of the stop stays at 15 minutes or less. The gate review found that an earlier version of the breaker rule broke this in some short outages: up to 15.67 minutes with 200 apps and 15.05 with 100, and 20.6 when 6 of 200 repositories always timed out. The rule was changed (test request, 30 seconds, order of the tick), and a second script that follows the rules more closely was run on 2026-12-23. It is not part of the repository either. The table shows the worst age minus the stop, in minutes:

| Stop, 1 to 15 minutes in steps of 30 s, also 20 and 30 | 15 min: 50 apps | 100 | 200 | 5 min: 50 apps | 100 | 200 |
|---|---|---|---|---|---|---|
| GitHub outage, with `502` and with timeouts | 13.1 | 13.1 | 13.9 | 7.0 | 9.9 | 13.0 |
| Worker down | 13.1 | 13.1 | 13.1 | 6.9 | 9.3 | 12.9 |
| Rate-limit pause | 13.0 | 13.1 | 13.1 | 7.0 | 9.1 | 12.9 |

- 40,920 runs, the 10-minute setting included for outages (at most 12.8). None passed 15 minutes. Outages at the 15-minute setting used 100 random seeds for each length and kind of failure, everything else 30.
- The worst case is an outage of 1 minute with timeouts and 200 apps: 13.85 minutes, which leaves 1.15 minutes.
- **Always failing repositories.** With 6, 12 or 20 repositories that always time out, out of 50, 100 or 200, the breaker stayed closed while GitHub worked, and healthy apps reached at most 12.2 minutes. With an outage of 3 minutes on top it was 13.1.
- Very small or very busy instances, outages of 1 to 15 minutes: 13.1 with 1 app, 14.1 with 5 apps, and 13.8 with 200 apps, webhooks and "Refresh all" together (1, 3 and 10 minutes).
- In normal use the second script gave at most 13.1 minutes, like the first. Use never passed 50%.
- The length of a rate-limit pause is the time until GitHub's instructions allow the next request, including the waits that double when GitHub names no time.

**Limits of the simulations.** They model the written rules, not the code. Both cover REST requests only. GraphQL has its own budget with the same rules and is used only for changed apps. Both leave out database time and hours in which many apps download files at once.

| Rule | First script (freshness table above) | Second script (stop table) |
|---|---|---|
| Running syncs when a rate-limit pause starts | Continue after the pause | End, stay due, as written |
| Test request of the breaker | Not modelled | A different, recently synced app each time, as written |
| Room for manual and webhook work | Checked once, for 4 requests, although a sync may use 7 | Checked for every request, as written |
| `installation-reconcile` | Not modelled | 2 or 3 requests per interval |
| Daily full pass | No run of its own, but every sync already has no `304` | Same |
| Restart of the worker | At once | 20 s after the stop ends |
| `app-enrich`, partial outages (some GitHub endpoints down) | Not modelled | Not modelled |

At 200 apps the released tokens pay for 4.5 requests per sync at the default interval, and freshness holds up to about 5.6 (first script).

### Derived community data
- **Open issue count** comes from GraphQL `issues(states: OPEN)`. The REST field `open_issues_count` is not used, because REST counts pull requests as issues.
- **First-time contributor** (FR-19c) uses `GET /repos/{owner}/{repo}/issues?creator={login}&state=all&sort=created&direction=asc&per_page=100`. The author is a first-timer if no earlier item is an issue or a merged PR. If GitHub refuses the search, the item gets no badge. GraphQL `authorAssociation` is not used, because it is defined by commits, not by issues.
- **Contributors** are listed by following `Link` headers, up to 5 pages. GitHub links only the first 500 author emails to users and caches this list for a few hours. So the "500+" of FR-17 may never show with the real GitHub. It stays, and T-136 looks at it.

### Star history
**Decision: `GET /repos/{owner}/{repo}/stargazers/history`.** The user chose this on 2026-12-23.

FR-18 first read the stargazer list with `starred_at`. A read-only App cannot rely on that. GitHub announced on 2026-06-30 that the list "will be limited to admins and collaborators", from July 2026 (effective date not confirmed), and that others may get empty responses or `403`. GitHub's two reference pages differ on the permission: the starring page accepts Metadata read *or* Contents write, while the App permission page lists the endpoint only under Contents write. The restriction applies in both cases. The PRD text of FR-18 was edited in place under `openspec/changes/fr-18-star-history-endpoint/proposal.md`. The user's review of the exact wording is pending (Q-1 in `architecture.md` §10).

| Option | Pros | Cons |
|---|---|---|
| **A. Star-history endpoint** | Metadata read only. Full history. Never returns a stargazer's identity. Few requests | Days, not times, and not guaranteed to be UTC. New endpoint |
| B. No backfill; the chart starts at the first sync | Nothing to build | An app with years of history starts empty. Not chosen by the user |
| C. Stargazer list with write or collaborator access | Exact times | Breaks FR-2, NFR-6 and SR-7. Exposes identities |

**What the endpoint returns.** Weeks, newest first, back towards the week the repository was created. Each week has `week` (Unix time of its start), `total`, and `days`, seven counts starting on Sunday. Weeks without stars contain zeros. A page holds at most 30 weeks, and `page` goes up to 100, so 3,000 weeks can be read. That is more than GitHub has existed, so no cap is needed.

**How the backfill works**
1. The import writes the first daily snapshot and a `star_backfills` row with `status = pending` and the star total recorded at this first sync, from the repository metadata (`total_at_start`, also the first snapshot). If that total is 0, the backfill is complete at once.
2. `star-backfill` reads pages with `per_page=30` and follows the `Link` header until there is no next page. After each page it stores the days and `next_page` in one transaction, so it can stop and resume. If a new week starts in between, pages overlap and never leave a gap; days are upserted, so an overlap changes nothing.
3. Each week is checked: seven whole numbers of 0 or more that add up to `total`. The start is rounded to the nearest midnight UTC to find the Sunday, and the days are counted from that date.
4. Only days with stars and before the first snapshot are stored, as `app_id`, `day` and `new_stars`. After the last page comes the **total check** below. Then `status` becomes `complete`.
5. The chart shows the running sum of these days, then the daily snapshots. Until the status is `complete`, it starts at the first snapshot and shows "Partial history".

**Wrong or missing answers**
- **No false zero.** If the history is empty or adds up to 0 while either star count read by the total check is above 0, nothing is kept and the status becomes `failed`.
- `403`, `404`, `422` or a page that fails the check in step 3 also give `failed`, with an error code. The daily full pass tries again. A failed backfill never puts the app in the sync error state.
- **Total check.** GitHub says that its count leaves out removed stars, but does not say so for the history, so the two can differ. Comparing with the total at the first sync would also report every star that arrives between the import and the end of the backfill. The two numbers are therefore read at the same moment:
  1. Read `GET /repos/{owner}/{repo}/stargazers/count` (Metadata read), then page 1 of the history again, then the count again. If the two counts differ, a star changed in between: repeat, at most 3 times. If they still differ, skip the check until the next daily full pass.
  2. `history_total` is the sum of the stored days plus the days from the first snapshot's day on. Those are in page 1, which covers 30 weeks. If page 1 no longer reaches back that far, the whole history is read again and each week is counted once. `compared_total` is the count.
  3. If they are equal, there is no note. If they differ, the chart shows both numbers in a note. Nothing is scaled.
  4. While the note is shown, or if the check was skipped, the daily full pass repeats the check with a full read of the history, paid from the star-history share. The note goes away when the numbers agree, for example if GitHub's history was a little behind its count.

**Cost.** One request per 30 weeks: 9 for a 5-year-old repository and 33 for one as old as GitHub. For 100 apps of 5 years that is 900 requests once. The 5% share releases 450 an hour, so it takes about 2 hours in the background; 200 apps take about 3 hours. This is a calculation.

**Tests**
- 120 stars over several weeks: the daily increases of the cumulative series match the fixture's daily counts.
- A week start that is not midnight UTC, on both sides of it.
- Stop after page 1 and resume, also after a new week has started.
- Empty answer, all zeros, `403` and `422` with a total above 0: no rows, "Partial history", retry the next day.
- History total different from the current star total: the note shows, and goes away once they agree.
- A star that arrives after the import and before the backfill ends, also on the import day, and one that arrives between the two count requests: no note.
- Budget reached: the backfill pauses, scheduled sync keeps its pace, the backfill resumes.
- No request to the stargazer list itself (`/stargazers`; `/stargazers/count` returns only a number), and no login or user ID from a star in the database.

## Consequences
- Positive: idle portfolios cost almost nothing. The budget cannot be exceeded by a burst of jobs. Sync works without webhooks.
- Negative / trade-offs: probe behaviour depends on GitHub updating an item's `updated_at` after a review. This is expected but not documented on the pages checked, so the daily full pass is required, not optional.
- Follow-ups:
  - Contract tests against recorded fixtures for every endpoint and query.
  - Pacing tests run the real scheduler and gateway with a simulated clock, no `304`, at both intervals and with 1, 50, 100 and 200 apps, for every situation in the simulation table. Every case that is not bold stays below 15 minutes, and use stays at or below 50%.
  - Stop tests (FR-23): worker killed for 10 minutes, a `retry-after` of 10 minutes, and outages from 1 to 15 minutes in steps of 30 seconds and of 30 minutes, with `502` and with timeouts, with 50, 100 and 200 apps. Also 6 of 200 repositories that always time out: the breaker stays closed. Each checks the age minus the stop, and that the displayed age equals the real time since the start of the last stored sync.
  - Milestone tests: closing an issue, editing a milestone and creating the first milestone, each without a push, show up within one interval.
  - Rename tests: `301` with the same ID, and an old name that now belongs to another repository.
  - Before the first release, call the star-history endpoint once with a real read-only installation, for a public and a private repository. No live call was made at this stage.
  - The FR-23 soak test (50 apps, 2 hours) records the `304` ratio and answers the validator question.

## Sources
- REST limits: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- Conditional requests and pacing: https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api
- GraphQL limits: https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api
- GraphQL schema: https://docs.github.com/public/fpt/schema.docs.graphql
- Stargazers and star history: https://docs.github.com/en/rest/activity/starring
- Permission of both endpoints: https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
- Restriction of the stargazer list, 2026-06-30: https://blog.github.com/changelog/2026-06-30-upcoming-access-restrictions-to-public-api-endpoints-and-ui-views/
- Repository, with `301` for a rename: https://docs.github.com/en/rest/repos/repos#get-a-repository
- Milestones: https://docs.github.com/en/rest/issues/milestones
- Issues: https://docs.github.com/en/rest/issues/issues
- Blobs: https://docs.github.com/en/rest/git/blobs
- Contributors: https://docs.github.com/en/rest/repos/repos#list-repository-contributors
- API versions: https://docs.github.com/en/rest/about-the-rest-api/api-versions
- Failed deliveries: https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries
