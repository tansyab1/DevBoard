# ADR-0004: Background jobs and process split

| Field | Value |
|---|---|
| Status | Proposed. Takes effect when the `architecture_approved` gate passes |
| Date | 2026-12-23 |
| Amended | 2026-12-29, accepted by the user: RF-1, RF-2, RF-3, F-1 to F-6 (`openspec/changes/outage-and-lifecycle-rules`, `openspec/changes/document-gaps-m0`). Later on the same day, also accepted by the user (question dialog, 2026-12-29): outage rows of a killed worker, who writes `worker_state`, `outage_partial`, and when the totals of a day are complete (`openspec/changes/outage-and-lifecycle-rules`). Then accepted with the answer "ok": P and T (`openspec/changes/open-questions-2026-12-29`) |
| Deciders | Architecture stage (BMAD architect role, autopilot). The DevBoard maintainer can revise it |

## Context
DevBoard needs scheduled sync, on-demand refresh, webhook-triggered sync, import and star backfill (FR-3, FR-18, FR-23 to FR-25). One failing repository must not block the others, and a restart may lose only in-flight work (NFR-9, NFR-10). One command must start everything (NFR-13).

## Options considered

| Option | Pros | Cons |
|---|---|---|
| **A. pg-boss in a separate worker process** | Uses the existing PostgreSQL. Cron, retries and one-job-per-key policies built in. A job can be queued in the same transaction as the data change | Adds a second process |
| B. BullMQ + Redis | Fast, popular | A second datastore to run, secure and back up. The volume here does not need it |
| C. Graphile Worker | Also PostgreSQL-based, light | Still 0.18. No clear gain over A |
| D. Timers inside the web process | No extra process | Parsing and sync compete with page rendering. Restarts lose the queue. The web process would need the App private key |

## Decision
We will run **pg-boss 12** with a separate `worker` process built from the same image as `web`.

| Queue | Trigger | Policy | Work |
|---|---|---|---|
| `schedule-tick` | Every minute, and at once when the worker starts or a pause ends | `exclusive` | Queue `app-sync-scheduled` for the apps that are due, the app whose last attempt started longest ago first, successful or not (`apps.last_attempt_at`; a sync that found no room in the budget is no attempt), and no more than the released tokens can pay for (ADR-0005). Queue `app-sync` for run items that still wait for budget |
| `installation-reconcile` | Every sync interval, webhook, import, connection check, "Unhide and re-import" | `stately`, no key | Compare granted repositories with `apps`; add, or delete when access is gone. An open circuit breaker does not hold it back (ADR-0005). Inserts follow the lock rule in ADR-0007. Also deletes unused `github_users` rows |
| `app-sync-scheduled` | Tick | `stately`, keyed by `appId` | One app: probe, fetch changes, store. Ends at once if the app is no longer due |
| `app-sync` | Manual refresh, webhook, import, unhide | `stately`, keyed by `appId` | The same work, paid from the shared part of the budget |
| `app-enrich` | After a sync that found changes | `stately`, keyed by `appId` | Contributors, first-time check, closed items of the last 90 days, package versions |
| `star-backfill` | After import | `stately`, keyed by `appId` | FR-18 history from GitHub's star-history endpoint, 30 weeks per page, resumable by page (ADR-0005) |
| `daily-snapshot` | 00:10 UTC, and at worker start if the day's rows are missing | `exclusive` | One `metric_snapshots` row per visible app. The first row of an app is written by its import |
| `maintenance` | 03:30 UTC, and at worker start if the last run is over 24 hours ago | `exclusive` | Totals for every finished day that has none yet, then retention clean-up. The totals of a day are complete when its row `totals_done` exists. It is written in the same transaction as the totals. Raw events are deleted only for such days (`architecture.md` §6) |

Rules:

- `stately` allows one queued and one active job per app and queue. A webhook that arrives during an `app-sync` therefore gets one follow-up sync. `installation-reconcile` works the same way for the whole installation: any number of requests during a run give exactly one more run. With `exclusive` they would be refused and lost. Tested with pg-boss 12.43.0 and five requests during a run: `exclusive` accepted 0, `stately` accepted 1, which ran afterwards.
- **Scheduled work has its own queue and its own workers**, so a flood of webhooks or refreshes cannot hold it back. The two queues can sync one app at the same time. That is safe: the store transaction locks the app row and discards its result if a sync that started later has already stored (`last_synced_at` is the start time of the stored sync).
- Priority in `app-sync`: manual 10, webhook 5, import 3. If a job for the same key already waits, the same transaction updates it, and raises its priority if the new request has a higher one. The update is needed in every case: it locks the waiting job, so no worker starts it before our transaction is complete. If that job has started meanwhile, the request is sent again, at most 3 times.
- **Nothing but codes and internal IDs reaches pg-boss.** Payloads and singleton keys hold internal IDs, never a repository name or content. pg-boss also stores what a handler throws or returns, in `output`, and an Octokit or Drizzle error contains the repository URL or the query parameters. So:
  - Every handler is registered through one function, `defineJob()` in `platform/jobs`. A lint rule forbids `boss.work()`, `boss.fail()` and `boss.complete()` elsewhere.
  - It catches every error, writes it to the log through the safe serialiser (`architecture.md` §8), and throws a new `JobFailure` that has only a code from a fixed list and the internal ID. It has no cause, no stack and no original message. A successful handler returns nothing.
  - pg-boss also stores errors of its own database statements, past `defineJob()`. So it gets its database access through an adapter in `platform/jobs` that passes on only the code of an error.
  - `defineJob()` ends the work with a deadline of its own, shorter than the expiry of the queue, and the code `timeout`. For the two sync queues it is 270 seconds.
  - No dead-letter queue, because pg-boss copies payload and output into it. `persistWarnings`, `persistQueueStats` and `registerInstance` are off. pg-boss's `error` and `warning` events go through the same serialiser.
  - Finished jobs are deleted after 1 day (`deleteAfterSeconds`) instead of pg-boss's 7, and waiting jobs after 1 day instead of 14, by a clean-up of pg-boss that runs every hour while the worker runs, so after about 25 hours at most. This includes the queue `__pgboss__send-it`.
  - pg-boss's own timeout entry holds only its fixed message and file paths of the code. It appears only if a handler ignores the signal of the deadline.
  - Tested with pg-boss 12.43.0, `@octokit/core` 7.0.8, Drizzle 0.45.4 and PostgreSQL 18: without the wrapper both failed jobs stored the marker repository name; with it no table did (ADR-0007).
- Both sync queues have a pg-boss retry limit of 0. All other queues have 0 too, unless their task sets a limit. `daily-snapshot` sets one, because a missed day cannot be read later.
- **Retry of a sync is app state instead.** When one app fails, the worker sets `apps.next_sync_at` to 1, 2, 4 and 8 minutes later, but never later than the app's next slot, and once per slot after that (ADR-0005). The attempts after failures 1 to 4 run like a webhook sync: in `app-sync`, with its own workers and the shared budget (cap of 47%). Without room, the app waits for its slot and then runs as a normal scheduled sync. So failing apps do not use up the tokens of the healthy ones. This avoids the documented `stately` limit on jobs in the `retry` state. A GitHub outage or rate-limit response is not a failure of the app: it stays due and keeps its place in the order of the tick (ADR-0005, "Pauses").
- The worker runs 4 `app-sync-scheduled` and 4 other `app-sync` jobs at once. The GitHub gateway (ADR-0005) limits requests across all jobs.
- **Jobs left by a killed worker.** pg-boss keeps the job of a killed worker as `active`, and `stately` then blocks the next job of the same app until the entry expires, after 15 minutes by default. In a test on pg-boss 12.43.0 the app did not sync again within 150 s. So before the worker takes any job, `platform/jobs` closes every entry that is still `active`, with the code `worker_stopped`. With that step the app synced at once. This is safe because of the single-worker lock below. As a second safety net, entries of the two sync queues expire after 5 minutes.
- **Single worker, enforced by the database.** Before anything else, the worker opens one dedicated connection straight to PostgreSQL, not from the pool and not through a transaction-mode pooler, and calls `pg_try_advisory_lock` with a fixed key. It holds this session lock for its whole life.
  - *Lock not free:* the worker stands by and tries again every 2 seconds. It takes no job, calls no API and closes no job. `/healthz` answers `200` with `standby`, so a platform with rolling updates goes on and stops the old worker.
  - *Lock taken:* it waits 15 seconds, then closes old active jobs and starts. The wait lets a predecessor that lost its connection stop first.
  - *Connection lost:* it runs `SELECT 1` on that connection every 5 seconds. After an error, or 5 seconds without an answer, the process exits at once, without finishing its jobs. That is at most 10 seconds after the loss, so inside the 15. The container restarts and stands by again. TCP keepalive on the connection makes PostgreSQL free the lock of a vanished host after about 25 seconds.
  - *Rolling restart:* the old worker gets `SIGTERM`, finishes within 25 seconds and frees the lock; the new one starts about 15 to 20 seconds later. This gap is recorded as a worker stop.
  - *What remains:* a process that is frozen for longer than 15 seconds could send a few more requests when it wakes, before its check ends it. The budget is in the database, and the store rules discard an older result, so no data is harmed.
  - Tested with two workers on PostgreSQL 18: the second stood by; after `kill -9` of the first it had the lock within 2 s and closed the old job 15 s after that. When the server ended the holder's lock connection, the holder exited at once and a third worker took over. The same app never ran twice at once.
- **Heartbeat and pauses.** The worker writes `worker_state.seen_at` every 10 seconds. When a worker takes the lock, a gap of over 10 seconds since then becomes a `worker_stop` row in `sync_pauses`. Only the holder of the lock writes `worker_state`; a waiting worker that did so would hide a stop. The gateway writes `outage`, `outage_partial` and `rate_limit` rows (ADR-0005). If a killed worker left an outage row of either kind open, the next worker ends it at the last heartbeat. A `rate_limit` row stays open until the stored time. The freshness metric uses them (`architecture.md` §6).
- On `SIGTERM` the worker stops fetching and gives active jobs 25 seconds. The process exits after 28 seconds in any case, also when the database is silent. An interrupted scheduled sync is still due, and an interrupted run item is still waiting, so the next tick queues both again. An interrupted webhook sync is covered by the app's next slot.
- The pg-boss schema is created in the migration step by the owner role. Runtime processes use `migrate: false`.

## Consequences
- Positive: pages stay fast during a full sync. No Redis. Queue state survives restarts and is covered by the database backup.
- Negative / trade-offs:
  - Queue polling adds a small steady load to PostgreSQL. The interactive queues poll every second so that a refresh starts quickly.
  - Exactly one worker works at a time, so a restart costs about 15 to 20 seconds of sync.
- Follow-ups: the job-output test in SR-15. A test kills the worker with `SIGKILL` during a sync, starts it again, and checks that the same app syncs on the next tick (NFR-10, FR-23). A **two-worker test**: start two workers with work waiting, and check that only one takes jobs and calls GitHub and that no app is synced twice at once; then `SIGKILL` the holder, end its lock connection, and do a rolling restart, and check each time that exactly one worker continues. A test requests a reconcile during a running one, and checks that it runs again.

## Sources
- Queue policies: https://github.com/timgit/pg-boss/blob/master/docs/api/queues.md
- Runtime roles and `migrate: false`: https://github.com/timgit/pg-boss/blob/master/docs/install.md
- Drizzle transaction adapter: https://github.com/timgit/pg-boss/blob/master/docs/api/adapters.md
