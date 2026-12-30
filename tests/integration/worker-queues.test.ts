import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { pgSchema, uuid } from "drizzle-orm/pg-core";
import { describe, expect, test, vi } from "vitest";
import type { Database } from "@/platform/db";
import { instanceState } from "@/platform/db/schema";
import { JOBS, type JobDefinition } from "@/platform/jobs";
import { deletionFirst, writerFirst } from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { registerQueues } from "@/worker/register";
import { createTickClock } from "@/worker/tick-clock";
import { activeInstance, inLock, jobRows, start, UNTIL } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import {
  PLAIN_KEY,
  runInProcess,
  startReal,
  temporaryFile,
  workerSettings,
} from "./support/worker";
import { setupBundle } from "./support/worker-bundle";

const WORKING = "the worker works";
const TAKEOVER_MS = 15_000;
const TICK_LIMIT_MS = 180_000;
const REAL_TEST_MS = 300_000;

const postgres = setupPostgres();
const bundle = setupBundle();

async function working({ appUrl }: TestDatabase) {
  const worker = runInProcess({ databaseUrl: appUrl });
  await worker.reached(TAKEOVER_MS);
  worker.advance(TAKEOVER_MS);
  await worker.said(WORKING);
  return worker;
}

const statesOf = async (db: Database, queue: string) =>
  (await jobRows(db, queue)).map(({ state }) => state);

test("the real entry point takes a job of each queue", { timeout: REAL_TEST_MS }, async () => {
  const database = await activeInstance(postgres);
  const { jobs } = await start(database, "web");
  const appId = randomUUID();
  const definitions = Object.values(JOBS) as readonly JobDefinition<object | null>[];
  for (const job of definitions) {
    const payload = job.key === undefined ? null : { appId };
    await inLock(database.app, (transaction) => jobs.send(transaction, job, payload));
  }

  const settings = workerSettings(database.appUrl, temporaryFile(PLAIN_KEY));
  const worker = startReal({ bundle: bundle(), settings });
  await worker.said(WORKING);
  for (const { queue } of definitions) {
    await vi.waitFor(
      async () => expect((await statesOf(database.app, queue))[0], queue).toBe("completed"),
      UNTIL,
    );
  }
  worker.child.kill("SIGTERM");
  expect(await worker.exited).toBe(0);
});

test("schedules exist for tick, reconcile, daily-snapshot and maintenance", async () => {
  const database = await activeInstance(postgres);
  const schedules = async () => {
    const { rows } = await database.app.execute<{ line: string }>(
      sql`select concat_ws(' | ', name, cron, timezone) as line from pgboss.schedule order by name`,
    );
    return rows.map(({ line }) => line);
  };
  const expected = (minutes: number) => [
    "daily-snapshot | 10 0 * * * | UTC",
    `installation-reconcile | */${minutes} * * * * | UTC`,
    "maintenance | 30 3 * * * | UTC",
    "schedule-tick | * * * * * | UTC",
  ];
  const first = await working(database);
  expect(await schedules()).toEqual(expected(15));
  first.stop();
  await first.ended;

  // The next start brings the one schedule of the queue up to date and adds none.
  await database.owner.update(instanceState).set({ syncIntervalMinutes: 5 });
  await working(database);
  expect(await schedules()).toEqual(expected(5));
});

test("every queue exists with its policy", async () => {
  const database = await activeInstance(postgres);
  await working(database);
  const { rows } = await database.app.execute(
    sql`select name, policy from pgboss.queue where name not like '\\_\\_%' order by name`,
  );
  const wanted = Object.values(JOBS).map(({ queue, policy }) => ({ name: queue, policy }));
  expect(rows).toEqual(wanted.toSorted((a, b) => (a.name < b.name ? -1 : 1)));
});

test("a tick keeps /healthz at 200 for longer than 3 minutes", async () => {
  const database = await activeInstance(postgres);
  const worker = await working(database);
  // The one that the start queues.
  await vi.waitFor(
    async () => expect(await statesOf(database.app, "schedule-tick")).toContain("completed"),
    UNTIL,
  );
  // Now it is 3 minutes and 15 seconds after the lock.
  worker.advance(TICK_LIMIT_MS - 1);
  expect(await worker.askHealth()).toEqual({ status: 200, body: { status: "ok" } });
});

test("while the instance is unconfigured, the start queues no tick", async () => {
  const database = await postgres.createDatabase();
  const worker = await working(database);
  expect(worker.exit).not.toHaveBeenCalled();
  // One of the schedule may come at any time, and leaves a marker with it.
  const { rows } = await database.app.execute(sql`
    select 1 from pgboss.job where name = 'schedule-tick'
      and not exists (select 1 from pgboss.job where name = '__pgboss__send-it')`);
  expect(rows).toEqual([]);
});

describe("the tick of the start and a deletion of all data", () => {
  const jobTable = pgSchema("pgboss").table("job", { id: uuid() });

  /** Queues without workers, because their polling would also wait for the locks of the race. */
  async function registration(database: TestDatabase) {
    const { jobs } = await start(database, "web");
    const context = {
      jobs: { ...jobs, work: () => Promise.resolve() },
      database: database.app,
      ticks: createTickClock(() => 0),
    };
    return () => registerQueues(context as unknown as WorkerContext);
  }

  test("a start that waits for the deletion queues nothing", async () => {
    const database = await activeInstance(postgres);
    const { writer, tablesWithRows } = await deletionFirst(database, await registration(database));
    expect(writer.status).toBe("fulfilled");
    expect(tablesWithRows).toEqual([]);
  });

  test("a tick that is queued first is deleted", async () => {
    const database = await activeInstance(postgres);
    const register = await registration(database);
    const { writer, tablesWithRows } = await writerFirst(database, jobTable, register);
    expect(writer.status).toBe("fulfilled");
    expect(tablesWithRows).toEqual([]);
  });
});
