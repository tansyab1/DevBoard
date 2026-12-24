# Spike T-148: pg-boss 12 with typed jobs, no stored error text, and the queue policies

Requirement: NR-013. Design: ADR-0004, ADR-0007, plan §4.2 and §7. Date: 2026-12-24. Base commit: `405b3c5`.

## Result

**T-037 can build ADR-0004 on pg-boss 12.43.0 with our schema and the runtime role.** `defineJob()` alone is not enough. T-037 also needs its own database adapter and its own deadline for each job (§8).

| Question | Answer |
|---|---|
| Does a thrown error reach a table? | Yes, with message, stack, cause and all properties. With `defineJob()` the marker is in no table (§1) |
| Does `stately` behave as ADR-0004 expects? | Yes: one active and one waiting job per key, also with two pg-boss instances (§2) |
| Is a job rolled back with our transaction? | Yes, if `db` is passed with the call. It is then written by our connection (§3) |

Seven points do not work by themselves:

1. **pg-boss stores its own database errors, past `defineJob()`.** If completing a job fails, the whole PostgreSQL error goes into `output`. The adapter reduces it to a code (§1).
2. **One `DELETE FROM pgboss.job` can leave jobs behind.** 8 of 300 deletions did. For T-109 (§6).
3. **Finished jobs can stay for up to 2 days, not 1,** because pg-boss cleans up once a day by default. Set `maintenanceIntervalSeconds` (§4).
4. **A waiting job keeps its low priority** when a more urgent request for the same app arrives. The sender must raise it (§2).
5. **`createQueue()` does not change an existing queue.** Every start must also call `updateQueue()` (§2).
6. **The first send of a process needs a second connection.** Ten first sends at once blocked a pool of ten. Call `start()` before the first send (§3).
7. **`stop()` does not return while the database is silent.** The worker needs its own limit (§4).

No decision of the user is needed. ADR-0004 and ADR-0007 need small changes of wording (§9), which go through the normal change route. **The approved texts were not changed.**

## How it was tried

- PostgreSQL 18.7 in one container, with the three migrations of `405b3c5` applied by our own migrator. pg-boss ran as `devboard_app`, with `migrate: false` and warnings, statistics and instance records off. Exceptions are named.
- pg-boss 12.43.0 (schema 49), pg 8.23.1, Drizzle 0.45.4, Zod 4.6.7, Node.js 24.24.0.
- The lock of T-031 is the real file from its branch at `ca57ae7`, which is not merged yet.
- "Marker found in" means a search of the text of every row in every table of every schema, `pg_catalog` included, as superuser.
- A small TCP proxy between pg-boss and PostgreSQL cut or silenced the connection. The machine was heavily loaded, so times are rough.
- Output is shortened. No trial code is committed.

**Not tried:** `docker stop` on the worker's container, TLS to PostgreSQL, the dedicated lock connection of ADR-0004, and a real pause of a day. For the pause, the times that pg-boss stores were set back.

## 1. What an error writes

**Approved (ADR-0004):** `defineJob()` catches every error and throws a `JobFailure` with a code and an ID. "pg-boss's own timeout entry holds only its fixed message and file paths of the code."

**Experiment:** handlers fail in five ways, first registered with `boss.work()` and then through a prototype of `defineJob()`.

```text
== raw boss.work()
thrown           failed     {"name":"Error","cause":{"name":"Error","stack":"Error: params: MARKER-acme-secret-repo …
rejected object  failed     {"query":"MARKER-acme-secret-repo"}
rejected string  failed     {"value":"MARKER-acme-secret-repo"}
returned         completed  {"title":"MARKER-acme-secret-repo"}
timeout          failed     {"name":"Error","stack":"Error: handler execution exceeded 1s\n    at Timeout._onTimeout (file:///home/…
marker found in: pgboss.job_common:4 (105 relations searched)

== with defineJob()
thrown           failed     {"id":"f0ec2a59-…","code":"internal_error","name":"JobFailure","message":"internal_error"}
rejected object, rejected string: the same
returned         completed  null
timeout          failed     {"name":"Error","stack":"Error: handler execution exceeded 1s\n    at Timeout._onTimeout (file:///home/…
marker found in: nothing (105 relations searched)
```

What pg-boss writes by itself:

| Event | Stored in `output` | From |
|---|---|---|
| Handler exceeds `expireInSeconds` | Fixed message and a stack with file paths | The running worker |
| Killed worker, entry expires | `{"value":{"message":"job timed out"}}` | The next monitor pass |
| `stop()` runs out of time | `{"value":"pg-boss shut down while active"}` | `stop()` |
| **Completing the job fails** | **The whole PostgreSQL error** | The running worker |

The last row is new. The handler succeeded, but the row was locked and the statement limit ended pg-boss's own `UPDATE`:

```text
handler finished: true | job: failed {"code":"57014","file":"postgres.c","line":"3448","name":"error",
  "stack":"error: canceling statement due to statement timeout\n    at /home/…
```

pg-boss catches the error of its own statement and passes it to `fail()`, where no wrapper of the handler can reach it. Its statement holds job IDs and `null`, so no repository name was seen there. But it is not "only a code", and we do not control the text.

**Both gaps close** with an own adapter that throws only codes, and an own deadline shorter than `expireInSeconds` that ends the work through `job.signal`:

```text
complete() cancelled, own adapter: {"code":"57014","name":"JobDatabaseError","message":"database error 57014"}
deadline 1.5 s, expiry 3 s, handler obeys the signal:   {"id":"9d2e3bd9-…","code":"timeout","name":"JobFailure","message":"timeout"}
deadline 1.5 s, expiry 3 s, handler ignores the signal: {"name":"Error","stack":"Error: handler execution exceeded 3s\n    at …
```

A handler that ignores the signal still gives pg-boss's fixed message and file paths. `defineJob()` must not end such a job itself: the next job of the app could then start beside the old handler. pg-boss fetches nothing with that worker until the handler returns, and says so in an `error` event.

**Other tables**

- A dead-letter queue copies the error into `source_output`, marker included. So: no dead-letter queue, as approved.
- With `persistWarnings`, `persistQueueStats` or `registerInstance` switched on, the runtime role gets `42501 permission denied`. The tables stayed empty. The migration of T-025 therefore backs up the setting.
- The `error` and `warning` events carry original error texts, and a slow-query warning carries SQL with its values. They belong in the safe serialiser, as approved.

**For T-037:** the test "a timeout stores no message" passes for a handler that obeys the signal. Add a test for a failed completion.

## 2. Queue policies

**Approved (ADR-0004):** "`stately` allows one queued and one active job per app and queue." With `exclusive`, requests during a run are refused.

**Experiment:** five sends for key `a` while a job of `a` runs.

```text
stately    accepted 1 of 5 | other key accepted
exclusive  accepted 0 of 5 | other key accepted
short      accepted 1 of 5 | other key accepted   (but two jobs of 'a' then ran at once)
singleton  accepted 5 of 5 | other key accepted
standard   accepted 5 of 5 | other key accepted
```

**The policies fit.** A refused send returns `null` and throws nothing. ADR-0004 uses only `stately` and `exclusive`; `short` and `singleton` have no use here.

**Two pg-boss instances,** four workers each, six keys, with new requests all the time:

```text
{ sent: 3120, accepted: 183, done: 183, maxPerKey: 1, errors: [] }
```

A busy app at the head of the queue does not hold back the others: the next fetch gave app `b`, although a job of `a` with a higher priority was waiting.

**Priority.** The fetch order follows it (`a10 c10 b5 d3`). But a second request does not raise the job that already waits:

```text
import waits with priority 3, manual refresh sends priority 10: null | rows: created/p3
boss.update():                                                         rows: created/p10
```

So a manual refresh would wait behind all webhooks. `boss.update(queue, undefined, { singletonKey, priority, db })` works inside our transaction and keeps the payload. It also lowers a priority if asked to. A manual refresh has the highest priority, so it may always call it. A webhook must first read the priority of the waiting job (`boss.findJobs()`, not tried).

**Retries.** pg-boss gives each queue 2 retries unless told otherwise. With `stately`, the second job of a key loses its retries while the first one waits for its own:

```text
real worker, both always fail: 1@0.0s 2@1.5s 1@3.5s 1@7.0s | failed/rc2 failed/rc0
```

ADR-0004 sets 0 for the two sync queues and nothing for the others. **T-037 should make 0 the default.** `app-enrich` and `star-backfill` may set more: the lost retry then does no harm, because the first job does the same work.

**Killed worker.** The entry stays `active`, one new send waits, and nothing of that app runs. Closing the entry with `boss.fail(queue, id, { code: "worker_stopped" })` freed it at once, as ADR-0004 says. An `exclusive` queue refuses every send until then, so an open `schedule-tick` entry stops the tick. The step must therefore cover all queues.

**Settings of an existing queue**

```text
createQueue again:  {"policy":"stately","retry_limit":0,"expire_seconds":900,"deletion_seconds":604800,…}   (nothing changed)
updateQueue:        {"policy":"stately","retry_limit":0,"expire_seconds":300,"deletion_seconds":86400,…}
updateQueue with policy: queue policy cannot be changed after creation
deleteQueue:        42501 permission denied for function delete_queue
```

**For T-037 and T-040:**

- Each start calls `createQueue()` and then `updateQueue()` for all queues. Two instances did this at the same time in 20 rounds without an error.
- `web` must do it too: a send to a queue that nobody has created fails with `Queue app-sync does not exist`, and during an update the new worker may still stand by.
- A new policy, or the removal of a queue, needs a migration.

## 3. Sending inside our own transaction

**Approved (plan §4.2):** "a job is queued only in a transaction that holds the lock."

**Experiment:** `writeWithLock()` of T-031 with `boss.send(…, { db: fromDrizzle(tx, sql) })`.

```text
commit: written | jobs: 2
job row written by our transaction: true | statements outside it: []
rollback: later step fails | jobs: 2
old generation: {"outcome":"refused","reason":"old_generation"} | jobs: 2
without the lock: TypeError This transaction holds no instance lock. | jobs: 2
second waiting job inside a transaction: {"again":null,"next":true} | the transaction goes on, jobs: 3
send that waits for a deletion: {"outcome":"refused","reason":"old_generation"} | jobs: 0
insert() of k1,k2,k1 with a node-postgres client: rows 2 | after rollback: 0
db option forgotten, transaction rolled back, jobs: forgot-db
```

- The job goes through **our** connection only because of the `db` option. The last line shows the trap: without it, pg-boss uses its own connection and the job survives the rollback. **So the public `send` of `platform/jobs` takes a `LockedTransaction` as a required argument** and calls `assertInstanceLock()`.
- Two transactions that send the same key wait for each other, and in the opposite order they deadlock (`40P01`). Rule 4 of plan §4.2 (order by app ID) is needed.

**The first send needs a second connection.** pg-boss reads the settings of the queue outside our transaction once and then keeps them. `getQueue()` does not fill that memory, but `start()` does:

```text
10 transactions at once, pool of 10, start() not called: 9 x timeout exceeded when trying to connect, 1 x ok
10 transactions at once, pool of 10, start() called:     10 x ok
```

**For T-037:** in `web`, pg-boss gets no pool of its own. It uses the adapter over the existing pool, with `supervise: false` and `schedule: false`. `start()` must have ended before the first send. It sent 6 statements, and in the next 15 s none.

## 4. The worker's own pool, maintenance, outage and stop

**Approved (ADR-0004):** the interactive queues poll every second; finished and waiting jobs leave after 1 day; on `SIGTERM`, active jobs get 25 seconds.

**Connections.** pg-boss opens up to 10 by default. 14 workers in 8 queues polled every second, at light load:

```text
max 2:  start after p50 480 ms, p95 969 ms, errors 0
max 4:  start after p50 491 ms, p95 934 ms, errors 0
max 10: start after p50 616 ms, p95 975 ms, errors 0
```

`max: 4` is enough. A running handler holds none of them.

**Limits.** 30 of the 65 statements of one monitor pass set `lock_timeout = 30000`, and 29 take an advisory lock. The limits of `platform/db` (5 s and 10 s) are shorter, so this pool needs its own: `statement_timeout` and `transaction_timeout` of 60 s ran without an error. No pass changed the schema. `reindex: false` keeps it so, because the runtime role does not own the indexes.

**Throughput.** One worker takes one job per poll, also when many wait. 60 jobs of 50 ms with 4 workers took 14.1 s, and 0.9 s with `burstWhenBatchFull: true`. T-040 should set it for the sync queues.

**Clean-up.** By default, pg-boss deletes old jobs once every 24 hours for each queue. A job may so stay for almost 2 days:

```text
{}                               rows of a finished and an unclaimed job left after 4 s and a monitor pass: 2
{"maintenanceIntervalSeconds":3} rows of a finished and an unclaimed job left after 4 s and a monitor pass: 0
```

**For T-037:** `maintenanceIntervalSeconds: 3600`, so a job leaves after at most about 25 hours.

**The database goes away.** pg-boss reconnects by itself:

| Case | Result |
|---|---|
| All connections ended by the server while 4 handlers run | All 4 jobs completed. pg-boss tries again after 0.25 s and 1 s |
| No connection for 12 s | New jobs ran 2.7 s after the return. Jobs that ended during the gap **stayed `active`** |
| Silent for 25 s | New jobs ran 2.9 s after the return |

Entries that stay `active` block their app until they expire. In the approved design this is rare: the lock connection breaks as well, the process exits, and the next start closes them. The expiry of 5 minutes covers the rest. The monitor runs once a minute, so count on about 6 minutes.

**Stop**

```text
handler of 3 s                      exit 0 after 2.9 s | rows: completed,completed,created
handler that never ends, limit 8 s  exit 0 after 8.1 s | rows: failed,failed ("pg-boss shut down while active"),created
database cut before the stop        exit 0 after 5.6 s | rows: active,active,created
database silent before the stop     killed after 45 s  | rows: active,active,created
database silent, own limit of 12 s  exit 1 after 12.1 s
```

The waiting job is not fetched and stays for the next worker. In the run with the limit of 8 s, the proxy had also reset all connections when the stop began. With a silent database, `stop({ timeout })` does not end.

**For T-038:** call `stop({ timeout: 25_000 })` and set a timer that ends the process after 28 s in any case. **The Compose file must set `stop_grace_period: 30s`.** Docker's default is 10 s, and no approved document names the setting.

## 5. Schedules

**Approved (ADR-0004):** four schedules; `daily-snapshot` and `maintenance` also run at start if they are due.

**The runtime role creates and changes schedules.** It cannot remove one (`42501`), so that needs a migration. The queue must exist first (`23503`).

**After a pause,** `missed: "skip"`, the default, sends nothing for the past. `missed: "once"` sends one job, never many:

```text
pause of 1 day      minute, skip: 1   minute, once: 1   daily, skip: 0   daily, once: 1
pause of 5 days     minute, skip: 1   minute, once: 1   daily, skip: 0   daily, once: 1
```

The one job of "minute, skip" belongs to the current minute. An `exclusive` queue whose job was not taken for 2 minutes still had one row. **`skip` is right,** because the worker makes up for missed daily work itself.

**Time.** The time zone is `UTC` if none is given, and `30 3 * * *` stays at 03:30 UTC when the clocks change. pg-boss looks every 30 s, so a job comes up to about 30 s after its minute: at second 12 in one run and at second 23 in another. The tick is still once a minute.

**An extra queue.** pg-boss creates `__pgboss__send-it` itself and writes one finished row per scheduled job, with the queue name and the minute. It keeps them for 7 days, about 10,000 rows for the tick. `updateQueue()` on it lowered that to 1 day. The queue exists after `start()` with `schedule: true`.

## 6. "Delete all data" while workers run

**Approved (ADR-0007):** one transaction deletes "every row of the pg-boss job table".

**Experiment 1:** three handlers run, all rows are deleted, the handlers end, and one of them fails.

```text
deleted rows: 4 | handlers that ended later: 3 | rows that came back: 0 | events: []
```

Completing or failing a deleted job changes nothing and causes no error.

**Experiment 2:** a job fails **at the same moment**. pg-boss deletes the row and inserts a new one in one statement. Our `DELETE` waits for the old row, and does not see the new one:

```text
DELETE alone:       complete: left nothing | fail: deleted 0, left failed | fail with retry: deleted 0, left retry
real worker:        8 of 300 deletions left rows
repeat until empty: 0 of 300 deletions left rows, most passes 2, deadlocks 0
```

The rows that stay hold internal IDs and codes, but R-039 says that everything goes. **The fix for T-109,** inside the same transaction at `READ COMMITTED`:

```ts
do {
  await tx.execute(sql`delete from pgboss.job`);
} while (await exists(tx, sql`select 1 from pgboss.job`));
```

The check must be a query of its own and not the count of the `DELETE`, which was 0 while a row was left. `LOCK TABLE pgboss.job` before the delete is no solution: it ran into a deadlock with the worker (`40P01`). `boss.deleteAllJobs()` takes no transaction.

**What is left elsewhere**

- **No archive.** pg-boss 12 keeps finished jobs in the same table, and the statistics tables were empty.
- **`pgboss.queue.singletons_active`** holds the app IDs of running jobs until the next monitor pass, or for good if no worker runs. T-109 should set it to `NULL` in the same transaction. The runtime role may do so.
- **`pg_statistic`** kept the app ID after the delete and an `ANALYZE`, in the samples of `data`, `singleton_key` and the index `job_common_i3`:

```text
app ID after the delete, 7 s of monitoring and ANALYZE: pg_statistic:5
```

These are our random app IDs, not names and not GitHub IDs. NR-013 looks for the name of the repository, so it holds. If the IDs should go too, a migration sets statistics to 0 on `data`, `singleton_key`, `output` and `source_output` of `job` and `job_common`, on `queue.singletons_active`, and on the `singleton_key` expression of the indexes `job_common_i1`, `i2`, `i3`, `i4` and `i6`. With that, no sample was found. The columns alone were not enough. This is optional, and belongs with the GitHub IDs that T-026 reported.

## 7. Typed payloads

**Approved (T-037):** "a payload with a text field is refused."

**Experiment:** one strict Zod schema checks the payload before `send()` and again in the worker.

```text
app id                       sent
text field                   refused before the queue: unrecognized_keys name
name instead of the id       refused before the queue: invalid_format appId
after an upgrade:            completed | failed internal_error (old payload) | failed internal_error (no payload)
a schema with z.string() accepts a name: true
the key is not checked by a payload schema: 1 row
```

- pg-boss checks nothing itself. The schema must be checked on both sides.
- **An old payload after an upgrade** fails once with a code. That is safe for `app-sync-scheduled`, because the app stays due. A manual refresh or an import would lose its job, so a changed payload must accept the old form for one release (expand, migrate, contract, as for migrations). Jobs live for at most about a day.
- **A schema alone does not forbid text.** `defineJob()` should not take a free Zod schema. It should offer a few field types, such as `id()`, `count()` and `code([...])`, and build the strict schema itself. Then a text field is a type error.
- **The singleton key** is a second way in. `defineJob()` builds it from an ID field of the payload, and callers cannot set it.
- Scheduled jobs have no payload (`null`), and their schema must say so.

## 8. The way for T-037

T-037 builds on pg-boss, in `platform/jobs`, with these parts:

1. **`defineJob({ queue, payload, key, policy, retryLimit = 0, deadline, run })`**, with field types instead of a free schema. It catches every error, logs it through the safe serialiser, and throws a `JobFailure` without a stack. It returns nothing.
2. **`send(transaction, job, payload, { priority })`**, where `transaction` is a `LockedTransaction`. It passes `db` and raises the priority of a waiting job.
3. **An adapter for all of pg-boss's database access**, in `web` over the existing pool, in the worker over a pool of its own:

```ts
export class JobDatabaseError extends Error { … } // name and code, no stack, no original message

export function codesOnly(query: Query, log: (error: unknown) => void): IDatabase {
  return {
    async executeSql(text, values) {
      try {
        return await query(text, values);
      } catch (error) {
        log(error);
        throw new JobDatabaseError(codeOf(error));
      }
    },
  };
}
```

`codeOf()` gives the SQLSTATE or the socket code. For a lost connection without a code it must give `CONNECTION_CLOSED`, because pg-boss tries again only if it recognises the error. With the adapter, jobs still completed after their connections had been ended. pg-boss does not close a pool that it did not open, so the worker ends it after `stop()`.

4. **These settings:**

| Setting | `worker` | `web` |
|---|---|---|
| `migrate`, `persistWarnings`, `persistQueueStats`, `registerInstance`, `reindex` | `false` | `false` |
| `supervise`, `schedule` | `true`, only after the single-worker lock | `false` |
| `maintenanceIntervalSeconds` | 3600 | none |
| Pool | Own, `max: 4`, both time limits 60 s | The pool of `platform/db` |
| Every queue | `deleteAfterSeconds` and `retentionSeconds` 86400, retry limit 0 unless set | The same |
| `expireInSeconds` | 300 for the sync queues, with a deadline of 270 s | The same |

`reindex: false` follows from the missing right and was not part of the runs. The deadline of 270 s is a proposal.

**Tests to add to T-037:** a completion that fails stores a code only; a send without `db` is impossible by type; a more urgent request raises the waiting job; ten first sends at once succeed; a changed setting reaches an existing queue.

**For other tasks**

| Task | What to do |
|---|---|
| T-038 | Own time limit for the stop; close `active` entries of **all** queues; `stop_grace_period: 30s` in Compose |
| T-040 | `createQueue()` and `updateQueue()` at each start; `burstWhenBatchFull`; keep `missed` at `skip`; 1 day for `__pgboss__send-it` |
| T-044 to T-046 | Nothing from pg-boss retries a sync. The state in `apps` decides alone, as approved |
| T-054 | A `null` from `send` means that a job already waits. The item stays waiting and is served by that job |
| T-066 | A purge leaves jobs with the internal app ID for up to about 25 hours. Their handler finds no app and ends |
| T-089 | Decide the retry limit of `star-backfill` |
| T-100, T-102 | Use the priority of ADR-0004. `send` raises a waiting job |
| T-109 | Delete until empty; clear `singletons_active`; test a job that fails at the same moment |
| T-114 | pg-boss cleans its own table. `maintenance` does nothing there |

## 9. Compared with the approved documents

| Approved text | Reality | Proposed wording |
|---|---|---|
| ADR-0004: `defineJob()` "catches every error …" | pg-boss also stores errors of its own statements | Add: "pg-boss gets its database access through an adapter in `platform/jobs` that passes on only the code of an error, because pg-boss also stores an error of its own statements." |
| ADR-0004: "pg-boss's own timeout entry holds only its fixed message and file paths of the code" | True, but T-037 asks for "no message" | Add: "`defineJob()` ends the work with its own, shorter deadline and the code `timeout`. pg-boss's entry appears only if a handler ignores the signal." |
| ADR-0004: "Finished jobs are deleted after 1 day" | Up to 2 days by default; markers of schedules 7 days | "Finished and waiting jobs are deleted after 1 day, by a clean-up that runs every hour. This includes pg-boss's own queue `__pgboss__send-it`." |
| ADR-0004: "Priority in `app-sync`: manual 10, webhook 5, import 3" | A waiting job keeps its priority | Add: "A request for an app whose job already waits raises that job to its own priority, if that is higher." |
| ADR-0004: "Both sync queues have a pg-boss retry limit of 0" | The others would get pg-boss's default of 2 | Add: "All other queues have 0 too, unless their task sets a limit." |
| ADR-0004: "On `SIGTERM` the worker … gives active jobs 25 seconds" | Not kept if the database is silent, or with Docker's 10 s | Add: "It exits after 28 seconds in any case. The container has a stop period of 30 seconds." |
| ADR-0007, "Delete all data", step 2: "every row of the pg-boss job table" | One `DELETE` can miss a job that fails at that moment | Add: "The job rows are deleted again until none is left, because pg-boss replaces the row of a failing job. `pgboss.queue.singletons_active` is cleared." |
| ADR-0007: "Migrations therefore set `SET STATISTICS 0` … on every column … that can hold text from GitHub or the owner" | Holds: jobs have no such text. Internal app IDs stay in `pg_statistic` | No change needed. Optional: include the ID columns (§6) |

All other statements of ADR-0004 that were tried hold, among them the policies, the blocked app after a killed worker, and `migrate: false`.
