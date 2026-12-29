import { Client, type Pool } from "pg";
import { expect, onTestFinished, test, vi } from "vitest";
import { openJobsPool } from "@/platform/db";
import type * as JobsModule from "@/platform/jobs";
import { startJobs } from "@/platform/jobs";
import { activeInstance } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { proxyTo, type CleanUps } from "./support/proxy";
import {
  PLAIN_KEY,
  runInProcess,
  startReal,
  temporaryFile,
  workerSettings,
} from "./support/worker";
import { setupBundle } from "./support/worker-bundle";

vi.mock("@/platform/jobs", async (importOriginal) => {
  const original = await importOriginal<typeof JobsModule>();
  return { ...original, startJobs: vi.fn(original.startJobs) };
});

const WORKING = "the worker works";
const STANDBY = "the worker stands by, because another one holds the lock";
const TAKEOVER_MS = 15_000;
const REAL_TEST_MS = 300_000;
/** pg-boss looks for due clean-ups once a minute. */
const UNTIL = { timeout: 150_000, interval: 200 };
/** Longer than both limits of the other pool: 5 seconds for a statement, 10 for a transaction. */
const OTHER_LIMITS_SECONDS = 11;

const postgres = setupPostgres();
const bundle = setupBundle();

async function working({ appUrl }: TestDatabase) {
  vi.mocked(startJobs).mockClear();
  const worker = runInProcess({ databaseUrl: appUrl });
  await worker.reached(TAKEOVER_MS);
  worker.advance(TAKEOVER_MS);
  await worker.said(WORKING);
  const bossPool = vi.mocked(startJobs).mock.calls[0]?.[0].pool;
  if (!bossPool) throw new Error("pg-boss has no pool");
  return { ...worker, bossPool };
}

/** A transaction of the owner without the limits of our pools. It ends with the test. */
async function openTransaction({ ownerUrl }: TestDatabase, ...statements: string[]) {
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  onTestFinished(() => client.end());
  const { rows } = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
  await client.query("BEGIN");
  for (const statement of statements) await client.query(statement);
  return { pid: rows[0]?.pid ?? 0, rollback: () => client.query("ROLLBACK") };
}

/** The statements that wait for this transaction, and whether one has outlasted the limits of the other pool. */
async function waitingFor({ app }: TestDatabase, pid: number) {
  const { rows } = await app.$client.query<{ count: number; isPatient: boolean }>(
    `SELECT count(*)::int AS count,
       coalesce(max(clock_timestamp() - query_start) > $2 * interval '1 second', false) AS "isPatient"
     FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`,
    [pid, OTHER_LIMITS_SECONDS],
  );
  return rows[0];
}

test(
  "pg-boss uses its own 4 connections in the real entry point",
  { timeout: REAL_TEST_MS },
  async () => {
    const database = await activeInstance(postgres);
    const settings = workerSettings(database.appUrl, temporaryFile(PLAIN_KEY));
    const worker = startReal({ bundle: bundle(), settings });
    await worker.said(WORKING);

    // More than 4 workers of the queues poll every second, so they use every connection they can get.
    const holder = await openTransaction(
      database,
      "LOCK TABLE pgboss.job IN ACCESS EXCLUSIVE MODE",
    );
    await vi.waitFor(async () => {
      expect(await waitingFor(database, holder.pid)).toEqual({ count: 4, isPatient: true });
    }, UNTIL);

    await holder.rollback();
    worker.child.kill("SIGTERM");
    expect(await worker.exited).toBe(0);
  },
);

test("its limits are 60 seconds, and those of the other 10 stay", async () => {
  const { bossPool, database } = await working(await activeInstance(postgres));
  const limitsOf = async (pool: Pool) => {
    const { rows } = await pool.query<object>(
      `SELECT current_setting('statement_timeout') AS statement,
         current_setting('transaction_timeout') AS transaction`,
    );
    return { ...rows[0], max: pool.options.max };
  };
  expect(await limitsOf(bossPool)).toEqual({ statement: "1min", transaction: "1min", max: 4 });
  expect(await limitsOf(database.$client)).toEqual({
    statement: "5s",
    transaction: "10s",
    max: 10,
  });
});

test(
  "a clean-up of pg-boss takes no lock on instance_state",
  { timeout: REAL_TEST_MS },
  async () => {
    const database = await activeInstance(postgres);
    await working(database);
    const { $client: owner } = database.owner;
    const dueAt = (time: string) =>
      owner.query(`UPDATE pgboss.queue SET maintain_on = ${time} WHERE name = 'maintenance'`);
    // Not due while the test prepares the job.
    await dueAt("now()");
    await owner.query(
      `INSERT INTO pgboss.job (name, state, completed_on, deletion_seconds)
       VALUES ('maintenance', 'completed', now() - interval '2 days', 86400)`,
    );
    const old = "FROM pgboss.job WHERE name = 'maintenance' AND state = 'completed'";
    // Every other lock on the table would have to wait for this one.
    const instance = await openTransaction(
      database,
      "LOCK TABLE instance_state IN ACCESS EXCLUSIVE MODE",
    );
    const job = await openTransaction(database, `SELECT id ${old} FOR UPDATE`);
    await dueAt("NULL");

    // The clean-up has begun, and goes on for longer than the other pool allows.
    await vi.waitFor(async () => {
      expect(await waitingFor(database, job.pid)).toEqual({ count: 1, isPatient: true });
    }, UNTIL);
    expect(await waitingFor(database, instance.pid)).toMatchObject({ count: 0 });

    await job.rollback();
    await vi.waitFor(async () => {
      expect((await owner.query(`SELECT 1 ${old}`)).rowCount).toBe(0);
    }, UNTIL);
    expect(await waitingFor(database, instance.pid)).toMatchObject({ count: 0 });
  },
);

test("both pools are closed at the stop", async () => {
  const database = await activeInstance(postgres);
  const worker = await working(database);
  const { bossPool } = worker;
  expect(bossPool).not.toBe(worker.database.$client);

  const client = await bossPool.connect();
  worker.stop();
  await vi.waitUntil(() => bossPool.ending, UNTIL);
  // A connection of pg-boss is still in use, so the next worker must not get the lock yet.
  const next = runInProcess({ databaseUrl: database.appUrl });
  await next.said(STANDBY);
  expect(worker.exit).not.toHaveBeenCalled();
  client.release();
  await worker.ended;

  expect(worker.exit.mock.calls).toEqual([[0]]);
  expect([bossPool.ended, worker.database.$client.ended]).toEqual([true, true]);
  expect([bossPool.totalCount, worker.database.$client.totalCount]).toEqual([0, 0]);
});

test("a statement whose worker has died is over before the next worker works, and writes nothing", async () => {
  const database = await activeInstance(postgres);
  const cleanUps: CleanUps = [];
  onTestFinished(async () => {
    for (const cleanUp of cleanUps.toReversed()) await cleanUp();
  });
  const proxy = await proxyTo(database.appUrl, cleanUps);
  const pool = openJobsPool({ environment: "test", databaseUrl: proxy.url });
  cleanUps.push(() => pool.end());
  const holder = await openTransaction(database, "LOCK TABLE pgboss.job IN ACCESS EXCLUSIVE MODE");
  const insert = pool.query("INSERT INTO pgboss.job (name) VALUES ('maintenance')");
  insert.catch(() => {}); // Awaited below.
  await vi.waitFor(async () => {
    expect(await waitingFor(database, holder.pid)).toMatchObject({ count: 1 });
  }, UNTIL);

  // What the kernel does for a killed process: it closes the socket.
  proxy.disconnect();
  await expect(insert).rejects.toThrow();
  const { $client: app } = database.app;
  await vi.waitFor(
    async () => {
      const others = `SELECT state, wait_event_type FROM pg_stat_activity
        WHERE datname = current_database() AND query LIKE 'INSERT INTO pgboss.job%'`;
      expect((await app.query(others)).rows).toEqual([]);
    },
    { timeout: TAKEOVER_MS, interval: 200 },
  );

  await holder.rollback();
  expect((await app.query("SELECT 1 FROM pgboss.job")).rowCount).toBe(0);
});
