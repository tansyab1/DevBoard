# ADR-0007: Data lifecycle and migrations

| Field | Value |
|---|---|
| Status | Proposed. Takes effect when the `architecture_approved` gate passes |
| Date | 2026-12-23 |
| Amended | 2026-12-29, accepted by the user: RF-4, DG-6, A-25, F-8, F-12, F-13 (`openspec/changes/outage-and-lifecycle-rules`, `openspec/changes/document-gaps-m0`). Later on the same day, also accepted by the user (question dialog, 2026-12-29): the locks of an import, of a change of the interval, of several app rows and of "Sign out everywhere" (`openspec/changes/outage-and-lifecycle-rules`), and the token during a pause (`openspec/changes/decisions-2026-12-29`) |
| Deciders | Architecture stage (BMAD architect role, autopilot). The DevBoard maintainer can revise it |

## Context
FR-4 separates hide from purge. After a purge only the repository ID may remain, with no name and no date (A-UX10). Data must also go when GitHub access is revoked (NFR-8) and when the owner deletes everything (FR-28, A-UX11). A sync that is already running must not write data back. Migrations must be reversible (NFR-10).

## Options considered

| Option | Pros | Cons |
|---|---|---|
| A. Soft delete with a flag | Easy undo | Data stays in the database. Fails FR-4 |
| **B. Hard delete by foreign-key cascade, plus an ID-only exclusion table** | A purge is one statement and easy to test | No undo. The UI already warns about this |
| C. Per-app encryption keys, destroyed on purge | Would also cover backups | Too complex for one owner |

## Decision
We will use option B.

| Action | API | Effect |
|---|---|---|
| **Hide** | `PATCH /v1/apps/{appId}` `{"visibility":"hidden"}` | Sets `visibility` and `hidden_at` and raises `sync_generation`. Synced data stays. The app leaves the overview, inbox, sync list and search |
| **Unhide** | `PATCH /v1/apps/{appId}` `{"visibility":"visible"}` | Clears `hidden_at` and queues `app-sync` with manual priority |
| **Purge** | `POST /v1/apps/{appId}/purge`, hidden apps only, otherwise `409` | One transaction: insert `github_repo_id` into `excluded_repositories`, delete the `granted_repositories` row, delete the `apps` row (children cascade). `204` as soon as it commits. Then, as its own step, the clean-up of `github_users` below |
| **Unhide a purged app** | `DELETE /v1/excluded-repositories/{githubRepoId}` | Removes the exclusion and queues `installation-reconcile`, which imports it from scratch, also if it is a fork or archived and the saved choices leave those out |
| **Access revoked** | `installation-reconcile`, started by a webhook or the schedule | Same deletion as purge, but no exclusion row, so a new grant imports again |
| **Delete all data** | `POST /v1/instance/deletion` `{"confirmLogin":"…"}` | See below |

- `excluded_repositories` has one column, `github_repo_id`. It has no date and no name.
- `usage_events.app_id` is set to null when an app is deleted. The event keeps no trace of which app it was.
- **Unused people.** After the purge has committed, a second transaction deletes the `github_users` rows that nothing refers to, with `FOR UPDATE SKIP LOCKED`. A sync of another app may add a reference to such a person at that moment, and PostgreSQL then refuses the delete. So the step is separate, cannot undo the purge, and `web` tries it up to 5 times after the answer has been sent. **If all tries fail, the purge is still a success:** the answer stays `204` and only a code is logged. `installation-reconcile` runs the clean-up again every interval, before its first GitHub request, so a GitHub outage does not hold it up. That is within the one sync cycle of NFR-8 while the worker runs. Both also run after access is revoked. Every sync writes its people first, in ID order, so two syncs do not deadlock.
- **Late writes.** A sync transaction first locks the app row and compares `sync_generation` and `visibility` with the values it started from, and `last_synced_at` with its own start time (ADR-0004). If they differ, or the row is gone, it discards its results.
- **Late inserts.** The app-row lock cannot protect a row that does not exist yet, so a reconcile that listed repositories before a purge could insert the purged one again. The single `instance_state` row orders these actions:

  | Transaction | Lock on `instance_state` | Check after the lock |
  |---|---|---|
  | Purge; every insert and delete by `installation-reconcile` in `granted_repositories` and `apps` | `FOR NO KEY UPDATE`, so they run one after the other | Reconcile: `status` is onboarding or active, `data_generation` is unchanged since the listing, and the repository is not in `excluded_repositories` |
  | An import, which also changes the row itself (next slot, status) | `FOR NO KEY UPDATE` from the start. An import and a purge then wait for each other for a moment | `status` and `data_generation` as above, and the repository is not in `excluded_repositories` |
  | A change of the sync interval, which changes the row itself | `FOR NO KEY UPDATE` | `status` and `data_generation` as above, otherwise the change is refused. Without the check, a change that waits for "Delete all data" would write the old interval back |
  | Every other insert by `worker` or `web` | `FOR KEY SHARE`, so they do not wait for each other or for a purge | `status` and `data_generation` as above, otherwise discard. The owner's sign-in takes the lock without the check, so a session is either deleted with everything else or belongs to a new sign-in |
  | "Delete all data" and "Sign out everywhere" | First `LOCK TABLE instance_state IN EXCLUSIVE MODE`, then `FOR UPDATE` on the row. The table lock waits for the writes above, and new ones queue behind it, also while it still waits. The row lock alone would not do that. A sign-in at the same moment as "Sign out everywhere" is either finished before and ended too, or starts after and stays | — |

  Every transaction takes this lock before any app row, so they cannot deadlock on the two. Several app rows are locked in the order of their ID. The two deletions lock the table before its row. No other transaction locks the table by name, and none that holds the row starts a deletion. No transaction calls GitHub while it holds a lock. The exclusion list therefore always wins, also over automatic import (A-AR4).
- **Revoked access is confirmed before deleting.** A webhook only starts `installation-reconcile`; it never deletes by itself. Data is deleted only when a complete, successful listing of the installation lacks the repository. For an uninstalled App, `GET /app/installations/{id}` must return `404` while `GET /app` succeeds. One failed request never deletes data. A suspended installation is shown as an error and keeps its data.

**Delete all data**
1. The server compares `confirmLogin` with the stored owner login.
2. One transaction takes the table lock and the `FOR UPDATE` lock. It then deletes every row of every application table, including `sessions`, `usage_events`, `usage_daily_stats` and `excluded_repositories`, and every row of the pg-boss job table. `instance_state` keeps its one row, returns to `unconfigured` with default settings, and `data_generation` goes up by one. `last_deletion_id` is set to the `deletionId` that the browser sent. Everything runs on one connection, the job rows included.
   - **Order, children first:** `usage_events`, `sync_run_items`, `sync_runs`, `inbox_dismissals`, `activity_items`, `app_contributors`, `github_users`, all other children of `apps`, then `apps`, and last the tables without references and the job rows. With `apps` first, the cascade did not finish within 30 seconds on a full data set.
   - **Job rows:** they are deleted last, because pg-boss replaces the row of a job that fails at that moment. A new statement then checks whether any is left, and both are repeated until none is, at most 10 times, in the same transaction and within the same deadline. If rows are still left, everything is rolled back (`rolled_back`). `pgboss.queue.singletons_active` is cleared. The job table is never emptied with `TRUNCATE` or locked as a whole.
   - **Time limits:** `web` normally stops a statement after 5 seconds. This transaction lifts that with `SET LOCAL statement_timeout = 0` and changes `SET LOCAL transaction_timeout`: it sets it to 0 first and then to the time left until its deadline, at most 30 seconds. Without the 0, the limit that already runs would stay. That covers the wait for the lock and all statements.
   - **Deadline:** 30 seconds after the time inside `deletionId`, by the database clock, read with `clock_timestamp()` and never with `now()`, which is the start of the transaction. The server refuses an ID that is already past it, or more than 5 seconds in the future, and checks the deadline **once more right after it has both locks**.
3. Workers need no stop signal. A write that waits for the lock sees the new generation afterwards and discards its result.
4. The worker drops its installation token from memory and revokes it at GitHub. While GitHub has asked for a pause (rate limit), it drops the token at once and does not revoke it, also not later: the token is read-only and ends by itself within an hour.
5. The response clears the cookie. The worker does step 4 when it next finds the changed generation, at most one tick later. The browser goes to `/sign-in?deleted=1`.

There is no stored "deleting" state. If the transaction fails, or `web` or the database stops halfway, PostgreSQL rolls everything back, the status stays `active` and the owner stays signed in. So there is nothing to recover at start. While the status is `unconfigured`, webhooks do nothing and the tick only does step 4. Data comes back only if the owner signs in and imports again.

The App private key and the other secrets are host configuration, not database data. The README says how to remove them.

**When the answer is lost.** The browser may lose the connection, or give up after 15 seconds for a purge or 45 seconds for "Delete all data". The server may also lose the database while it commits; it then answers `503` with the code `result_unknown`. In these cases the UI must not guess.

| Action | How the UI learns the result |
|---|---|
| Purge | It sends the same request again, up to 3 times. The purge limits its transaction to 5 seconds, and the repeat waits for the same lock, so it sees the final state. `204`: purged now. `404`: the app is gone, so this counts as success too. `409`: the app was made visible elsewhere and was not purged. The UI then reloads both app lists |
| Delete all data | It reads `GET /v1/instance/deletion/{deletionId}` every 5 seconds. This needs no session, because a completed deletion has removed it. The answer is `completed`, `running` or `not_completed`, which is final |

- **Why `not_completed` is final.** The read takes `FOR KEY SHARE` on `instance_state`. It answers `running` if it waits longer than 1 second or if the deadline has not passed. It answers `not_completed` only when it got the lock, the ID does not match and the deadline is over. From then on the deletion cannot commit: if it has not yet taken its lock, the check after the lock refuses it, and if it had the lock, the read would still be waiting. This does not depend on a timer. Both sides read the same database clock with `clock_timestamp()`, never `now()`, and the browser's clock is never used. Only a database clock that is set **back** past the deadline after the answer could break it. A failed deletion can therefore read `running` for up to 30 seconds.
- **`deletionId`** is a UUIDv7. The browser takes its time from `meta.serverTime` plus the time since that answer. If the ID is too old when the owner confirms, for example after the computer slept, the server answers `422` with `deletion_id_expired`, nothing is deleted, and the UI loads the time again and repeats.
- **Load.** The endpoint has its own limit of 20 reads per minute for each address, and at most 2 reads may wait for the lock at once in total; more get `429`. So it cannot use up the 10 connections of `web`.
- **Short writers.** `maintenance` deletes in batches of at most 5,000 rows, each its own transaction, and no writer transaction may last longer than 10 seconds (`transaction_timeout`), so a deletion waits at most about 10 seconds: writers that come later queue behind it.
- A `401` is not taken as proof of deletion, because the session may have ended for another reason.
- Only an error raised before `COMMIT` is reported as "nothing was purged" or "nothing was deleted" (`503`, code `rolled_back`).
- `last_deletion_id` says nothing about the owner or a repository. It does hold the time of the deletion, like the security log, and is overwritten by the next one.
- If the owner closes the tab, no message follows. The next visit shows the result: the sign-in page and an empty instance, or the unchanged data.

Tested on PostgreSQL 18 with a small model of the tables: a deletion that failed halfway, lost its connection or passed its time limit left all rows in place; a running one read `running`; a finished one read `completed`. On the full data set below: behind a writer that held the lock for 9 seconds, four reads all gave `running`; a wait past the deadline, and a request 31 seconds late, were refused and read `not_completed`; with the timer switched off, the check after the lock still refused; and a read after the deadline, while the deletion held the lock, gave `running` and then `completed`. A purge repeated while the first was still running waited, and then got `404`.

**Backups.** A purge cannot reach existing backups. Backups are kept for 14 days, so purged data is gone from them after at most 14 days. The README and the runbook state this.

**Restore.** An older backup brings back data that was purged after it was made, and it lacks the matching exclusions. The restore runbook therefore does this:
1. Stop `web` and `worker`.
2. If the current database can still be read, export the IDs in `excluded_repositories`.
3. Restore the backup into `db`.
4. Run `pnpm db:after-restore`. It deletes all sessions, purges again every repository on the exported list, and purges every app whose `appId` appears in a later "purge" event in the logs. The restored backup turns that internal ID back into a repository.
   - Logs rotate by size and are lost when Compose recreates a container. So the command checks that the `web` log starts before the backup was made. If it does not, and there is no exported list, it prints the app list and stops until the owner has confirmed which apps to purge again.
5. If the logs show a "delete all" event after the backup was made, the command stops. The owner must confirm that the deleted data should come back.
6. Start `web` and `worker`. The next `installation-reconcile` removes repositories whose access was revoked.

If the old database is lost and the logs do not reach back to the backup, nothing knows about later purges, and the owner has to remember them. This remainder is part of RR-1.

**Purge time.** A purge must fit the 500 ms write budget (NFR-2). Two tables grow with every sync, `usage_events` and `sync_run_items`. Both have an index on `app_id`, and scheduled rows are kept for 14 days instead of 13 months (`architecture.md` §6). A measurement on 2026-12-23 used PostgreSQL 18 in a container, synthetic data for 200 apps at the 5-minute interval, 1,008,000 rows in each table and 20,080 activity rows. Twenty purges took 101 to 306 ms, with a median of about 129 ms. Two further runs of 100 purges each ran beside four busy writers: the median was 99 and 126 ms, the 95th percentile 116 and 145 ms, and no purge failed. The slowest single purge was 378 ms, and 1,502 ms in a trial run; both came right after the test data had been loaded. NFR-2 is a 95th percentile, so the budget holds here, but on one machine only. The k6 test must confirm it. "Delete all data" took 1.5 to 2.9 s for the remaining 100 apps.

**Time of "Delete all data" on a full instance.** 200 apps, 1,008,000 rows in each of `usage_events` and `sync_run_items`, on 2026-12-23. Children first took 6.5 s on an idle machine, 4.3 s of it in the last step, `apps`, whose foreign keys look at the rows just deleted. While a simulation used the CPU, and after earlier attempts that were rolled back, it took 17.5 to 20.9 s, and 28.2 s including a wait of about 9 s for a writer. So it fits the 30 seconds, but a much slower host could miss them. Then everything rolls back and the owner sees that nothing was deleted. The full-size test must run on the reference host. If it takes over 15 s there, use `TRUNCATE` for all these tables except the job table in the same transaction: it took 9 ms and also rolls back, but it needs one more right for the runtime role and waits for a running backup.

**Planner statistics.** PostgreSQL keeps sample values of each column in `pg_statistic` and does not remove them with the row. In a test the names of a purged repository were still there after the purge. Migrations therefore set `SET STATISTICS 0`, when the table is created, on every column and index expression that can hold text or an ID from GitHub or the owner. The number of an issue or milestone is not such an ID. With that, nothing was found. Lowering it later does not remove old samples, so a migration test checks every such column.

**Migrations.**
- drizzle-kit drafts the tables. The SQL file is what counts, and a test compares it with the Drizzle schema. Snapshots are not kept. Each "up" file has a hand-written `down.sql` beside it. `pnpm db:rollback` applies it.
- CI runs up, down and up again on PostgreSQL and compares the schema dumps.
- Changes follow expand, migrate, contract, so the previous image still works during an upgrade.
- A `down.sql` that would lose data must say so in its header, and the runbook takes a backup first.

## Consequences
- Positive: each deletion rule is a database test. After a purge no table, job, system catalogue or container log holds the repository's name. `architecture.md` §6 lists every place and its rule. Backups hold it for up to 14 days, and freed disk pages until PostgreSQL reuses them; the encrypted disk covers those.
- Negative / trade-offs:
  - Hand-written `down.sql` files cost some effort per migration.
  - "Delete all data" can take longer than the 500 ms write budget on a full instance. It is a one-off action with its own 30-second limit (assumption A-AR8).
  - Short raw retention means that sync details per app older than 14 days are gone; only daily totals remain.
- Follow-ups: tests for purge during a sync, purge and delete-all during a reconcile, a purge while other apps with the same contributors sync, a failure, a lost connection and a time limit in the middle of delete-all (NFR-2: all rows are still there and the owner is still signed in), a lost answer for purge and delete-all, a deletion of a full-size data set, a deletion that waits past its deadline, a purge whose clean-up fails 5 times, revoke, re-grant, delete-all followed by a webhook, the log search, and the after-restore command (SR-15).

## Sources
- `installation_repositories` and `installation` events: https://docs.github.com/en/webhooks/webhook-events-and-payloads
- Token revocation: https://docs.github.com/en/rest/apps/installations#revoke-an-installation-access-token
- Row lock conflicts: https://www.postgresql.org/docs/18/explicit-locking.html
- pg-boss `deleteAllJobs`: https://github.com/timgit/pg-boss/blob/master/docs/api/jobs.md
