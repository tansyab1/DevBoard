import { sql } from "drizzle-orm";
import { pgSchema, uuid } from "drizzle-orm/pg-core";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { fromDrizzle } from "pg-boss";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { workerState } from "@/platform/db/schema";
import {
  code,
  defineJob,
  internalId,
  JobFailure,
  JobNotQueuedError,
  JOBS,
  startJobs,
  type JobContext,
  type Jobs,
} from "@/platform/jobs";
import { backendOf, deletionFirst, track, waitBehind, writerFirst } from "../support/deletion-race";
import {
  activeInstance as newInstance,
  inLock,
  jobRows,
  LOCK,
  MARKER,
  queue,
  settled,
  start,
  startRaw,
  tablesWith,
  UNTIL,
} from "./support/jobs";
import { setupPostgres } from "./support/postgres";

const postgres = setupPostgres();
const activeInstance = () => newInstance(postgres);

/** An error like those of Octokit and Drizzle: the name stands in every part of it. */
const leakyError = () =>
  Object.assign(new Error(`GET /repos/${MARKER}`, { cause: new Error(MARKER) }), {
    request: { url: MARKER },
    status: 502,
  });

const FAILURES: Record<string, () => Promise<never>> = {
  "an error with a cause and properties": () => Promise.reject(leakyError()),
  // The next two are no errors, but a library may throw them.
  "an object": () => Promise.reject(Object.assign(Object.create(null) as Error, { query: MARKER })),
  "a text": () => Promise.reject(MARKER as unknown as Error),
};

describe("what an error leaves in the tables of pg-boss", () => {
  test.each(Object.entries(FAILURES))(
    "a thrown error stores a code only: %s",
    async (_name, fail) => {
      const database = await activeInstance();
      const { jobs, log } = await start(database);
      await jobs.work(JOBS.appSync.handledBy(fail));
      await queue(jobs, database.app, randomUUID());

      const [row] = await settled(database.app, "app-sync");
      expect(row).toMatchObject({ state: "failed" });
      expect(row?.output).toEqual({
        name: "JobFailure",
        message: "internal_error",
        code: "internal_error",
        id: row?.id,
      });
      expect(await tablesWith(database.owner, MARKER)).toEqual([]);
      expect(log.join("")).toContain(row?.id);
      expect(log.join("")).not.toContain(MARKER);

      // The same without defineJob(), so the search does find a marker.
      const raw = await startRaw(database);
      await raw.work("app-enrich", { pollingIntervalSeconds: 0.5 }, fail);
      await raw.send("app-enrich", {});
      await settled(database.app, "app-enrich");
      expect(await tablesWith(database.owner, MARKER)).toEqual(["job_common"]);
    },
  );

  test("a handler chooses a code of the fixed list, and everything else of its error is dropped", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database);
    await jobs.work(
      JOBS.appSync.handledBy(() => {
        const failure = new JobFailure("rate_limited");
        expect(new JobFailure(MARKER as "timeout")).toMatchObject({ code: "internal_error" });
        throw Object.assign(failure, { message: MARKER, cause: MARKER, extra: MARKER });
      }),
    );
    await queue(jobs, database.app, randomUUID());
    const [row] = await settled(database.app, "app-sync");
    expect(row?.output).toMatchObject({ code: "rate_limited", message: "rate_limited" });
    expect(await tablesWith(database.owner, MARKER)).toEqual([]);
  });

  test("a returned value is not stored", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database);
    // @ts-expect-error A handler returns nothing.
    await jobs.work(JOBS.appSync.handledBy(() => Promise.resolve({ title: MARKER })));
    await queue(jobs, database.app, randomUUID());
    expect(await settled(database.app, "app-sync")).toMatchObject([
      { state: "completed", output: null },
    ]);
    expect(await tablesWith(database.owner, MARKER)).toEqual([]);

    const raw = await startRaw(database);
    await raw.work("app-enrich", { pollingIntervalSeconds: 0.5 }, () =>
      Promise.resolve({ title: MARKER }),
    );
    await raw.send("app-enrich", {});
    await settled(database.app, "app-enrich");
    expect(await tablesWith(database.owner, MARKER)).toEqual(["job_common"]);
  });

  test("a completion that fails stores a code only", async () => {
    const database = await activeInstance();
    // PostgreSQL repeats the text in the error of pg-boss's own statement.
    await database.owner.execute(
      sql.raw(`
        create function pgboss.refuse() returns trigger language plpgsql
          as $$ begin raise exception '${MARKER}' using detail = '${MARKER}'; end $$;
        create trigger refuse before update on pgboss.job_common for each row
          when (new.state = 'completed') execute function pgboss.refuse();
        grant execute on function pgboss.refuse() to devboard_app;`),
    );
    const { jobs, log } = await start(database);
    const ran = vi.fn(() => Promise.resolve());
    await jobs.work(JOBS.appSync.handledBy(ran));
    await queue(jobs, database.app, randomUUID());
    const [row] = await settled(database.app, "app-sync");
    expect(ran).toHaveBeenCalledTimes(1);
    expect(row).toMatchObject({ state: "failed", output: { code: "P0001" } });
    expect(Object.keys(row?.output as object).toSorted()).toEqual(["code", "message", "name"]);
    expect(await tablesWith(database.owner, MARKER)).toEqual([]);
    expect(log.join("")).toContain("P0001");
    expect(log.join("")).not.toContain(MARKER);

    const raw = await startRaw(database);
    await raw.work("app-enrich", { pollingIntervalSeconds: 0.5 }, () => Promise.resolve());
    await raw.send("app-enrich", {});
    await settled(database.app, "app-enrich");
    expect(await tablesWith(database.owner, MARKER)).toEqual(["job_common"]);
  });

  test("no dead-letter queue, warnings or statistics", async () => {
    const database = await activeInstance();
    // With these rights, a wrong setting would write rows and not only fail.
    await database.owner.execute(
      sql`grant insert, update on pgboss.warning, pgboss.queue_stats, pgboss.instance to devboard_app`,
    );
    const { jobs } = await start(database);
    await jobs.work(JOBS.appSync.handledBy(() => Promise.reject(leakyError())));
    await queue(jobs, database.app, randomUUID());
    await settled(database.app, "app-sync");
    const { rows } = await database.owner.execute(sql`
      select (select count(*) from pgboss.warning)::int as warnings,
        (select count(*) from pgboss.queue_stats)::int as statistics,
        (select count(*) from pgboss.instance)::int as instances,
        (select count(*) from pgboss.queue where dead_letter is not null)::int as dead_letter_queues,
        (select count(*) from pgboss.job where source_output is not null)::int as copies`);
    expect(rows).toEqual([
      { warnings: 0, statistics: 0, instances: 0, dead_letter_queues: 0, copies: 0 },
    ]);
  });
});

/** Ends after 1 second, is closed after 5.5 and expires after 10. */
const quick = defineJob({
  queue: "app-enrich",
  policy: "stately",
  payload: { appId: internalId() },
  key: "appId",
  expireInSeconds: 10,
  deadlineSeconds: 1,
});

describe("a handler that takes too long", () => {
  const sendQuick = (jobs: Jobs, db: Database, appId = randomUUID()) =>
    inLock(db, (transaction) => jobs.send(transaction, quick, { appId }));

  test("a timeout stores no message", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database, "worker", [quick]);
    await jobs.work(
      quick.handledBy(async (_payload, { signal }) => {
        await delay(60_000, undefined, { signal }).catch(() => {
          throw leakyError();
        });
      }),
    );
    await sendQuick(jobs, database.app);
    const [row] = await settled(database.app, quick.queue);
    expect(row?.output).toEqual({
      name: "JobFailure",
      message: "timeout",
      code: "timeout",
      id: row?.id,
    });
    expect(await tablesWith(database.owner, MARKER)).toEqual([]);
    expect(await tablesWith(database.owner, "file:")).toEqual([]);
  });

  test("a handler that returns early after the signal has not done its work", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database, "worker", [quick]);
    await jobs.work(
      quick.handledBy((_payload, { signal }) =>
        delay(60_000, undefined, { signal }).catch(() => {}),
      ),
    );
    await sendQuick(jobs, database.app);
    expect(await settled(database.app, quick.queue)).toMatchObject([
      { state: "failed", output: { code: "timeout" } },
    ]);
  });

  test("a handler that ignores the signal ends with a timeout, cannot write, and keeps its worker", async () => {
    const database = await activeInstance();
    const { jobs, log } = await start(database, "worker", [quick]);
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    const contexts: JobContext[] = [];
    await jobs.work(
      quick.handledBy(async (_payload, context) => {
        contexts.push(context);
        if (contexts.length === 1) await release.promise;
      }),
    );
    await sendQuick(jobs, database.app);
    await vi.waitUntil(() => contexts.length === 1, UNTIL);
    await sendQuick(jobs, database.app);

    const [row] = await settled(database.app, quick.queue);
    expect(row).toMatchObject({ state: "failed", output: { code: "timeout", message: "timeout" } });
    expect(await tablesWith(database.owner, "exceeded")).toEqual([]);
    expect(log.join("")).toContain("ignored");

    const late = contexts[0]?.write(database.app, LOCK, (transaction) =>
      transaction.insert(workerState).values({ startedAt: sql`now()`, seenAt: sql`now()` }),
    );
    await expect(late).rejects.toMatchObject({ code: "timeout" });
    expect(await database.owner.select().from(workerState)).toEqual([]);

    // Two polls later, the second job still waits: its worker is not free.
    await expect(
      vi.waitUntil(() => contexts.length > 1, { timeout: 2_000, interval: 50 }),
    ).rejects.toThrow();
    release.resolve();
    await vi.waitUntil(() => contexts.length === 2, UNTIL);
    expect(await settled(database.app, quick.queue, 2)).toMatchObject([
      { state: "failed", output: { code: "timeout" } },
      { state: "completed" },
    ]);
  });

  test("a write that is open when the time ends is rolled back", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database, "worker", [quick]);
    await jobs.work(
      quick.handledBy(async (_payload, { signal, write }) => {
        await write(database.app, LOCK, async (transaction) => {
          await transaction
            .insert(workerState)
            .values({ startedAt: sql`now()`, seenAt: sql`now()` });
          await delay(60_000, undefined, { signal }).catch(() => {});
        });
      }),
    );
    await sendQuick(jobs, database.app);
    expect(await settled(database.app, quick.queue)).toMatchObject([
      { output: { code: "timeout" } },
    ]);
    expect(await database.owner.select().from(workerState)).toEqual([]);
  });

  test("without a deadline of our own, pg-boss stores a message and paths of the code", async () => {
    const database = await activeInstance();
    const raw = await startRaw(database);
    await raw.createQueue(quick.queue, { expireInSeconds: 1, retryLimit: 0 });
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    await raw.work(quick.queue, { pollingIntervalSeconds: 0.5 }, () => release.promise);
    await raw.send(quick.queue, {});
    await settled(database.app, quick.queue);
    release.resolve();
    expect(await tablesWith(database.owner, "exceeded")).toEqual(["job_common"]);
    expect(await tablesWith(database.owner, "file:")).toEqual(["job_common"]);
  });
});

describe("the payload", () => {
  test("a payload with a text field is refused", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database, "web");
    const refused = [
      { appId: randomUUID(), name: MARKER },
      { appId: MARKER },
      { appId: 1_296_269 },
      {},
    ];
    for (const payload of refused) {
      const sending = inLock(database.app, (transaction) =>
        jobs.send(transaction, JOBS.appSync, payload as { appId: string }),
      );
      await expect(sending).rejects.toMatchObject({ name: "JobPayloadError" });
    }
    const wrongType = (transaction: LockedTransaction) =>
      // @ts-expect-error A field that the job does not define.
      jobs.send(transaction, JOBS.appSync, { appId: randomUUID(), name: MARKER });
    await expect(inLock(database.app, wrongType)).rejects.toThrow("app-sync");
    expect(await jobRows(database.app, "app-sync")).toEqual([]);
    expect(await tablesWith(database.owner, MARKER)).toEqual([]);
  });

  test("the worker checks it again, for example after an upgrade", async () => {
    const database = await activeInstance();
    const { jobs, log } = await start(database);
    const raw = await startRaw(database);
    for (const old of [{ repository: "old form" }, null])
      await raw.send("app-sync", old, {
        singletonKey: randomUUID(),
      });
    const ran = vi.fn(() => Promise.resolve());
    await jobs.work(JOBS.appSync.handledBy(ran));
    for (const row of await settled(database.app, "app-sync", 2)) {
      expect(row).toMatchObject({ state: "failed", output: { code: "internal_error" } });
    }
    expect(ran).not.toHaveBeenCalled();
    expect(log.join("")).not.toContain("old form");
  });

  test("the key comes from the payload, so one app waits once", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database, "web");
    const [one, other] = [randomUUID(), randomUUID()];
    expect(await queue(jobs, database.app, one)).toBe("queued");
    expect(await queue(jobs, database.app, one)).toBe("joined");
    expect(await queue(jobs, database.app, other)).toBe("queued");
    const { rows } = await database.app.execute(
      sql`select singleton_key as key, data from pgboss.job order by created_on`,
    );
    expect(rows).toEqual([
      { key: one, data: { appId: one } },
      { key: other, data: { appId: other } },
    ]);
  });
});

const jobCommon = pgSchema("pgboss").table("job_common", { id: uuid() });

describe("queueing with the lock", () => {
  test("a job is queued only in a transaction that holds the lock", async () => {
    const database = await activeInstance();
    const { app } = database;
    const { jobs } = await start(database, "web");
    const payload = { appId: randomUUID() };
    await app.transaction(async (transaction) => {
      // @ts-expect-error A transaction without the lock.
      await expect(jobs.send(transaction, JOBS.appSync, payload)).rejects.toThrow(TypeError);
    });
    // @ts-expect-error The pool: the job would stay after a rollback.
    await expect(jobs.send(app, JOBS.appSync, payload)).rejects.toThrow("holds no instance lock");
    expect(await jobRows(app, "app-sync")).toEqual([]);

    const rolledBack = inLock(app, async (transaction) => {
      expect(await jobs.send(transaction, JOBS.appSync, payload)).toBe("queued");
      expect(await jobRows(app, "app-sync")).toEqual([]);
      throw new Error("a later step failed");
    });
    await expect(rolledBack).rejects.toThrow("a later step failed");
    expect(await jobRows(app, "app-sync")).toEqual([]);

    expect(await queue(jobs, app, payload.appId)).toBe("queued");
    expect(await jobRows(app, "app-sync")).toMatchObject([{ state: "created", data: payload }]);
  });

  test("a job that waits for a deletion is not queued, and one before it is deleted", async () => {
    const waiting = await activeInstance();
    const second = await start(waiting, "web");
    const late = await deletionFirst(waiting, () =>
      inLock(waiting.app, (transaction) =>
        second.jobs.send(transaction, JOBS.appSync, { appId: randomUUID() }),
      ),
    );
    expect(late.writer).toMatchObject({ value: { outcome: "refused" } });
    expect(late.tablesWithRows).toEqual([]);

    const first = await activeInstance();
    const { jobs } = await start(first, "web");
    const early = await writerFirst(first, jobCommon, () => queue(jobs, first.app, randomUUID()));
    expect(early.writer).toMatchObject({ value: "queued" });
    expect(early.tablesWithRows).toEqual([]);
  });

  test("ten first jobs at once are queued with a pool of ten", async () => {
    const database = await activeInstance();
    await start(database, "web");
    // Another process, which has sent nothing yet.
    const jobs = await startJobs({ pool: database.app.$client, process: "web" });
    onTestFinished(() => jobs.stop());
    let open = 0;
    const allOpen = Promise.withResolvers<void>();
    const sends = Array.from({ length: 10 }, () =>
      inLock(database.app, async (transaction) => {
        open += 1;
        if (open === 10) allOpen.resolve();
        await allOpen.promise;
        return jobs.send(transaction, JOBS.appSync, { appId: randomUUID() });
      }),
    );
    for (const result of await Promise.all(sends))
      expect(result).toMatchObject({ value: "queued" });
    expect(await jobRows(database.app, "app-sync")).toHaveLength(10);
  });
});

describe("a request for an app whose job already waits", () => {
  test("raises the priority and never lowers it", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database, "web");
    const appId = randomUUID();
    const priorities: number[] = [];
    for (const priority of ["import", "manual", "webhook", undefined] as const) {
      await queue(jobs, database.app, appId, priority);
      const rows = await jobRows(database.app, "app-sync");
      expect(rows).toMatchObject([{ state: "created", data: { appId } }]);
      priorities.push(rows[0]?.priority ?? -1);
    }
    expect(priorities).toEqual([3, 10, 10, 10]);
  });

  test("two requests at the same time leave the higher priority", async () => {
    const database = await activeInstance();
    const { app, owner } = database;
    const { jobs } = await start(database, "web");
    const appId = randomUUID();
    await queue(jobs, app, appId, "import");
    let lower: ReturnType<typeof track<string>> | undefined;
    await inLock(app, async (transaction) => {
      await jobs.send(transaction, JOBS.appSync, { appId }, { priority: "manual" });
      lower = track(queue(jobs, app, appId, "webhook"));
      await waitBehind(owner, await backendOf(transaction), lower, "wait for the first request");
    });
    expect(await lower?.settled).toMatchObject({ value: "joined" });
    expect(await jobRows(app, "app-sync")).toMatchObject([{ priority: 10 }]);
  });

  test("the waiting job does not start before our transaction is complete", async () => {
    const database = await activeInstance();
    const { app } = database;
    const { jobs } = await start(database, "web");
    const worker = await startRaw(database);
    const appId = randomUUID();
    await queue(jobs, app, appId);

    // Without the update, a worker takes the job while our data is not visible yet.
    await inLock(app, async (transaction) => {
      const options = { singletonKey: appId, db: fromDrizzle(transaction, sql) };
      expect(await worker.send("app-sync", { appId }, options)).toBeNull();
      const taken = await worker.fetch("app-sync");
      expect(taken).toHaveLength(1);
      await worker.complete("app-sync", taken[0]?.id ?? "");
    });

    await queue(jobs, app, appId);
    await inLock(app, async (transaction) => {
      expect(await jobs.send(transaction, JOBS.appSync, { appId })).toBe("joined");
      expect(await worker.fetch("app-sync")).toEqual([]);
    });
    expect(await worker.fetch("app-sync")).toMatchObject([{ data: { appId } }]);
  });

  test("a job without a key behaves the same", async () => {
    const database = await activeInstance();
    const { app } = database;
    const { jobs } = await start(database, "web");
    const worker = await startRaw(database);
    const send = (transaction: LockedTransaction) =>
      jobs.send(transaction, JOBS.installationReconcile, null);
    expect(await inLock(app, send)).toMatchObject({ value: "queued" });
    await inLock(app, async (transaction) => {
      expect(await send(transaction)).toBe("joined");
      expect(await worker.fetch("installation-reconcile")).toEqual([]);
    });
    expect(await worker.fetch("installation-reconcile")).toHaveLength(1);
    expect(await inLock(app, send)).toMatchObject({ value: "queued" });
  });

  test("a job that starts between our two statements does not swallow the request", async () => {
    const database = await activeInstance();
    const { app } = database;
    const { jobs } = await start(database, "web");
    const worker = await startRaw(database);
    const appId = randomUUID();
    await queue(jobs, app, appId);
    const result = await inLock(app, async (transaction) => {
      const execute = transaction.execute.bind(transaction);
      // The first statement is the insert, which finds the waiting job.
      vi.spyOn(transaction, "execute").mockImplementationOnce((async (query: never) => {
        const refused = await execute(query);
        expect(await worker.fetch("app-sync")).toHaveLength(1);
        return refused;
      }) as never);
      return jobs.send(transaction, JOBS.appSync, { appId }, { priority: "manual" });
    });
    expect(result).toMatchObject({ value: "queued" });
    expect(await jobRows(app, "app-sync")).toMatchObject([
      { state: "active" },
      { state: "created", priority: 10 },
    ]);
  });

  test("a job that is being started while we send does not swallow the request", async () => {
    const database = await activeInstance();
    const { app, owner } = database;
    const { jobs } = await start(database, "web");
    const worker = await startRaw(database);
    const appId = randomUUID();
    await queue(jobs, app, appId);
    const request = await app.transaction(async (claim) => {
      const taken = await worker.fetch("app-sync", { db: fromDrizzle(claim, sql) });
      expect(taken).toHaveLength(1);
      const running = track(queue(jobs, app, appId));
      await waitBehind(owner, await backendOf(claim), running, "wait for the start of the job");
      return running;
    });
    expect(await request.settled).toMatchObject({ value: "queued" });
    expect((await jobRows(app, "app-sync")).map(({ state }) => state)).toEqual([
      "active",
      "created",
    ]);
  });

  test("after three attempts nothing is written, so no request is lost in silence", async () => {
    const database = await activeInstance();
    const { app } = database;
    const { jobs } = await start(database, "web");
    const worker = await startRaw(database);
    const appId = randomUUID();
    await queue(jobs, app, appId);
    let attempts = 0;
    const failing = inLock(app, async (transaction) => {
      await transaction.insert(workerState).values({ startedAt: sql`now()`, seenAt: sql`now()` });
      const execute = transaction.execute.bind(transaction);
      let isInsert = true;
      const spy = vi.spyOn(transaction, "execute").mockImplementation((async (query: never) => {
        const result = await execute(query);
        if (isInsert) {
          attempts += 1;
          const [started] = await worker.fetch("app-sync");
          await worker.complete("app-sync", started?.id ?? "");
        } else {
          await worker.send("app-sync", { appId }, { singletonKey: appId });
        }
        isInsert = !isInsert;
        return result;
      }) as never);
      // Drizzle sends its ROLLBACK through the same method.
      return jobs.send(transaction, JOBS.appSync, { appId }).finally(() => spy.mockRestore());
    });
    await expect(failing).rejects.toBeInstanceOf(JobNotQueuedError);
    expect(attempts).toBe(3);
    expect(await database.owner.select().from(workerState)).toEqual([]);
  });

  test("an exclusive queue answers that the job already runs", async () => {
    const database = await activeInstance();
    const { app } = database;
    const { jobs } = await start(database, "web");
    const worker = await startRaw(database);
    const tick = (transaction: LockedTransaction) =>
      jobs.send(transaction, JOBS.scheduleTick, null);
    expect(await inLock(app, tick)).toMatchObject({ value: "queued" });
    expect(await inLock(app, tick)).toMatchObject({ value: "joined" });
    expect(await worker.fetch("schedule-tick")).toHaveLength(1);
    expect(await inLock(app, tick)).toMatchObject({ value: "running" });
  });
});

describe("the order of the jobs of one transaction", () => {
  const send = (jobs: Jobs, db: Database, appIds: readonly string[]) =>
    inLock(db, async (transaction) => {
      for (const appId of appIds) await jobs.send(transaction, JOBS.appSyncScheduled, { appId });
    });
  /**
   * Writes the rows again, the last one first. PostgreSQL then finds jobs of the same time in this order. The
   * index holds the priority, so a change of it makes a new entry for the row.
   */
  const reverseRows = (db: Database, appIds: readonly string[]) =>
    inLock(db, async (transaction) => {
      for (const appId of appIds.toReversed()) {
        for (const step of [1, -1]) {
          await transaction.execute(sql`
            update pgboss.job set priority = priority + ${step}::integer
            where name = 'app-sync-scheduled' and data->>'appId' = ${appId}`);
        }
      }
    });
  const startedOf = async (jobs: Jobs, db: Database, count: number) => {
    const started: string[] = [];
    // With one worker. The two of this queue start neighbours at the same time.
    const { queue: name, policy } = JOBS.appSyncScheduled;
    const one = defineJob({ queue: name, policy, payload: { appId: internalId() } });
    await jobs.work(
      one.handledBy(({ appId }) => {
        started.push(appId);
        return Promise.resolve();
      }),
    );
    await settled(db, "app-sync-scheduled", count);
    return started;
  };

  test("they start in the order in which they were queued, whatever their IDs and rows say", async () => {
    const database = await activeInstance();
    const { app } = database;
    const { jobs } = await start(database);
    const appIds = Array.from({ length: 6 }, () => randomUUID());
    await send(jobs, app, appIds);
    await reverseRows(app, appIds);
    expect(await startedOf(jobs, app, 6)).toEqual(appIds);
  });

  test("a job that already waited keeps its place", async () => {
    const database = await activeInstance();
    const { app } = database;
    const { jobs } = await start(database);
    const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
    await send(jobs, app, [first, second]);
    await send(jobs, app, [third, first]);
    await reverseRows(app, [first, second, third]);
    expect(await startedOf(jobs, app, 3)).toEqual([first, second, third]);
  });
});

describe("queues and the worker", () => {
  const queueRow = async (db: Database, name: string) => {
    const { rows } = await db.execute(sql`
      select policy, retry_limit as retries, retry_delay as delay, expire_seconds as expiry, deletion_seconds as deletion,
        retention_seconds as retention from pgboss.queue where name = ${name}`);
    return rows[0];
  };

  test("every queue exists with its policy, and markers of schedules leave after a day", async () => {
    const database = await activeInstance();
    await start(database);
    const day = { deletion: 86_400, retention: 86_400 };
    for (const job of Object.values(JOBS)) {
      const { queue: name, policy, retryLimit, retryDelaySeconds, expireInSeconds } = job;
      expect(await queueRow(database.app, name)).toEqual({
        policy,
        retries: retryLimit,
        delay: retryDelaySeconds,
        expiry: expireInSeconds,
        ...day,
      });
    }
    expect(await queueRow(database.app, "__pgboss__send-it")).toMatchObject(day);
  });

  test("a changed setting reaches an existing queue", async () => {
    const database = await activeInstance();
    await start(database, "web");
    const changed = defineJob({
      queue: "app-sync",
      policy: "stately",
      payload: { appId: internalId(), reason: code(["import"]) },
      key: "appId",
      retryLimit: 2,
      expireInSeconds: 60,
      deadlineSeconds: 50,
    });
    await Promise.all([start(database, "worker", [changed]), start(database, "web", [changed])]);
    expect(await queueRow(database.app, "app-sync")).toMatchObject({ retries: 2, expiry: 60 });
  });

  test("a job reaches its handler, the most urgent one first", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database);
    const apps = { import: randomUUID(), manual: randomUUID(), webhook: randomUUID() };
    await queue(jobs, database.app, apps.import, "import");
    await queue(jobs, database.app, apps.manual, "manual");
    await queue(jobs, database.app, apps.webhook, "webhook");
    const one = defineJob({
      queue: "app-sync",
      policy: "stately",
      payload: { appId: internalId() },
    });
    const seen: string[] = [];
    await jobs.work(
      one.handledBy(({ appId }) => {
        seen.push(appId);
        return Promise.resolve();
      }),
    );
    await settled(database.app, "app-sync", 3);
    expect(seen).toEqual([apps.manual, apps.webhook, apps.import]);
  });

  test("jobs of a killed worker are closed, and the same app starts again", async () => {
    const database = await activeInstance();
    const { app } = database;
    const { jobs } = await start(database);
    const killed = await startRaw(database);
    const appId = randomUUID();
    await queue(jobs, app, appId);
    await inLock(app, (transaction) => jobs.send(transaction, JOBS.scheduleTick, null));
    expect(await killed.fetch("app-sync")).toHaveLength(1);
    expect(await killed.fetch("schedule-tick")).toHaveLength(1);
    await queue(jobs, app, appId);
    expect(await killed.fetch("app-sync")).toEqual([]);

    expect(await jobs.closeLeftJobs()).toBe(2);
    expect(await jobs.closeLeftJobs()).toBe(0);
    expect(await jobRows(app, "schedule-tick")).toMatchObject([
      { state: "failed", output: { code: "worker_stopped", message: "worker_stopped" } },
    ]);
    expect(await killed.fetch("app-sync")).toMatchObject([{ data: { appId } }]);
  });

  test("a job whose connection was lost is still completed", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database);
    await jobs.work(
      JOBS.appSync.handledBy(async () => {
        await database.owner.execute(sql`select pg_sleep(0)`);
        await postgres.asSuperuser(
          `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${database.name}'`,
        );
      }),
    );
    await queue(jobs, database.app, randomUUID());
    const [row] = await vi.waitFor(
      () => settled(database.app, "app-sync").catch(() => Promise.reject(new Error("not yet"))),
      UNTIL,
    );
    expect(row).toMatchObject({ state: "completed" });
  });

  test("a schedule runs in UTC and has no payload", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database);
    await jobs.schedule(JOBS.maintenance, "30 3 * * *");
    await jobs.schedule(JOBS.maintenance, "31 3 * * *");
    const { rows } = await database.app.execute(
      sql`select name, cron, timezone, data from pgboss.schedule`,
    );
    expect(rows).toEqual([
      { name: "maintenance", cron: "31 3 * * *", timezone: "UTC", data: null },
    ]);
  });

  test("a stop ends the wait for a handler, aborts its signal and leaves no marker", async () => {
    const database = await activeInstance();
    const { jobs } = await start(database);
    const context = Promise.withResolvers<JobContext>();
    await jobs.work(
      JOBS.appSync.handledBy(async (_payload, given) => {
        context.resolve(given);
        await delay(60_000, undefined, { signal: given.signal }).catch(() => {
          throw leakyError();
        });
      }),
    );
    await queue(jobs, database.app, randomUUID());
    const { signal } = await context.promise;
    await jobs.stop({ timeoutMs: 1_000 });
    expect(signal.aborted).toBe(true);
    expect(await jobRows(database.app, "app-sync")).toMatchObject([{ state: "failed" }]);
    expect(await tablesWith(database.owner, MARKER)).toEqual([]);
  });
});
