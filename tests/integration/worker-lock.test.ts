import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { once } from "node:events";
import { Client } from "pg";
import { afterEach, describe, expect, onTestFinished, test, vi } from "vitest";
import type { Database } from "@/platform/db";
import { connectionOptions } from "@/platform/db/address";
import { createLogger } from "@/platform/logging";
import type { Clock, WorkerContext } from "@/worker/context";
import { connectLock, lockSession } from "@/worker/lock";
import { registerQueues } from "@/worker/register";
import type * as RegisterModule from "@/worker/register";
import { jobRows, start as startJobsOf } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { proxyTo, type CleanUps } from "./support/proxy";
import {
  manualClock,
  PLAIN_KEY,
  runInProcess,
  startReal,
  temporaryFile,
  workerSettings,
} from "./support/worker";
import { setupBundle } from "./support/worker-bundle";

vi.mock("@/worker/register", async (importOriginal) => {
  const original = await importOriginal<typeof RegisterModule>();
  return { ...original, registerQueues: vi.fn(original.registerQueues) };
});

const LOCK_TAKEN = "the worker holds the lock";
const STANDBY = "the worker stands by, because another one holds the lock";
const WORKING = "the worker works";
const TAKEOVER_MS = 15_000;
const RETRY_MS = 2_000;
const CHECK_MS = 5_000;
const LIMIT_MS = 5_000;
/** Real takeovers wait for 15 seconds each, on a machine that may be busy. */
const REAL_TEST_MS = 300_000;

const postgres = setupPostgres();
const bundle = setupBundle();
const cleanUps: CleanUps = [];

afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0).toReversed()) await cleanUp();
});

/** The session that holds the lock of the worker in this database. */
async function holders({ app }: TestDatabase): Promise<number[]> {
  const { rows } = await app.execute<{ pid: number }>(sql`
    select pid from pg_locks
    where locktype = 'advisory' and granted
      and database = (select oid from pg_database where datname = current_database())`);
  return rows.map(({ pid }) => pid);
}

/** Ends the lock connection, as an administrator or a restart of the server does. */
async function endLockConnection(database: TestDatabase): Promise<void> {
  const [pid] = await holders(database);
  await database.app.execute(sql`select pg_terminate_backend(${pid})`);
}

/** A worker that has the lock and nothing else. */
async function otherWorker({ appUrl }: TestDatabase) {
  const lock = await connectLock({
    connection: connectionOptions("worker", "test", appUrl),
    clock: manualClock().clock,
    log: createLogger(() => {}),
    onLost: () => {},
  });
  onTestFinished(() => lock.release());
  await lock.acquire(new AbortController().signal);
  return lock;
}

/** An entry that a killed worker has left. */
async function leaveActiveJob(database: TestDatabase): Promise<void> {
  await database.owner.execute(sql`
    insert into pgboss.job (name, state, started_on, policy, retry_limit)
    values ('maintenance', 'active', now(), 'exclusive', 0)`);
}

const stateOfJob = async (db: Database) => (await jobRows(db, "maintenance"))[0];

/** Creates the queues, as an earlier start did. */
async function withQueues(): Promise<TestDatabase> {
  const database = await postgres.createDatabase();
  const { jobs } = await startJobsOf(database, "web");
  await jobs.stop({ timeoutMs: 1_000 });
  return database;
}

test("a standby answers 200 and standby", async () => {
  const database = await postgres.createDatabase();
  const other = await otherWorker(database);
  const worker = runInProcess({ databaseUrl: database.appUrl });

  await worker.said(STANDBY);
  expect(await worker.askHealth()).toEqual({ status: 200, body: { status: "standby" } });
  // It stays so for any time, and tries again every 2 seconds.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await worker.reached(RETRY_MS);
    worker.advance(RETRY_MS);
  }
  await worker.reached(RETRY_MS);
  expect((await worker.askHealth()).status).toBe(200);
  expect(worker.lines.filter(({ msg }) => msg === STANDBY)).toHaveLength(1);
  expect(worker.exit).not.toHaveBeenCalled();

  await other.release();
  worker.advance(RETRY_MS);
  await worker.said(LOCK_TAKEN);
  expect(await worker.askHealth()).toEqual({ status: 200, body: { status: "standby" } });
});

test("a takeover waits 15 seconds and closes old jobs", async () => {
  const database = await withQueues();
  await leaveActiveJob(database);
  const registered = vi.mocked(registerQueues).mockImplementation(async () => {
    // The old jobs are closed before the first queue has a handler.
    expect(await stateOfJob(database.app)).toMatchObject({ state: "failed" });
    return () => {};
  });
  const other = await otherWorker(database);
  const worker = runInProcess({ databaseUrl: database.appUrl });
  await worker.said(STANDBY);
  await other.release();
  await worker.reached(RETRY_MS);
  worker.advance(RETRY_MS);

  await worker.said(LOCK_TAKEN);
  await worker.reached(TAKEOVER_MS);
  worker.advance(TAKEOVER_MS - 1);
  expect(await stateOfJob(database.app)).toMatchObject({ state: "active" });
  // pg-boss itself has not started either: it would use the pool.
  expect(worker.database.$client.totalCount).toBe(0);

  worker.advance(1);
  await worker.said(WORKING);
  const job = await stateOfJob(database.app);
  expect(job).toMatchObject({ state: "failed" });
  expect(JSON.stringify(job?.output)).toContain("worker_stopped");
  expect(registered).toHaveBeenCalledTimes(1);
  expect(await worker.askHealth()).toEqual({ status: 200, body: { status: "ok" } });
});

test("a first start waits as well, because it cannot know whether another worker has just lost the lock", async () => {
  const database = await postgres.createDatabase();
  const worker = runInProcess({ databaseUrl: database.appUrl });
  await worker.said(LOCK_TAKEN);
  await worker.reached(TAKEOVER_MS);
  expect(worker.lines.map(({ msg }) => msg)).not.toContain(WORKING);
});

test("healthz fails after 3 minutes without a tick", async () => {
  const context = Promise.withResolvers<WorkerContext>();
  vi.mocked(registerQueues).mockImplementation((given) => {
    context.resolve(given);
    return Promise.resolve(() => {});
  });
  const worker = runInProcess({ databaseUrl: (await postgres.createDatabase()).appUrl });
  await worker.reached(TAKEOVER_MS);
  worker.advance(TAKEOVER_MS);
  await worker.said(WORKING);

  // The three minutes count from the moment when it got the lock.
  worker.advance(180_000 - TAKEOVER_MS - 1);
  expect(await worker.askHealth()).toEqual({ status: 200, body: { status: "ok" } });
  worker.advance(1);
  expect(await worker.askHealth()).toEqual({ status: 503, body: { status: "unavailable" } });

  (await context.promise).ticks.finished();
  expect(await worker.askHealth()).toEqual({ status: 200, body: { status: "ok" } });
});

describe("the lock connection", () => {
  async function lockThrough(url: string) {
    const time = manualClock();
    const onLost = vi.fn();
    let waits = 0;
    const clock: Clock = {
      ...time.clock,
      wait: (ms, signal) => {
        waits += 1;
        return time.clock.wait(ms, signal);
      },
    };
    const lock = await connectLock({
      connection: connectionOptions("worker", "test", url),
      clock,
      log: createLogger(() => {}),
      onLost,
    });
    cleanUps.push(() => lock.release());
    /**
     * Ends when so many questions have their answer, the one for the lock among them, or when the lock is lost.
     * Each question waits for its limit, and only after its answer for the next question. Both take 5 seconds,
     * so the time alone does not say which of them runs.
     */
    const answered = (questions: number) =>
      vi.waitUntil(() => waits >= 2 * questions || onLost.mock.calls.length > 0, {
        timeout: 60_000,
      });
    return { ...time, answered, onLost, lock };
  }
  const forever = new AbortController().signal;

  test("a silent one is given up after at most 10 seconds", async () => {
    const proxy = await proxyTo((await postgres.createDatabase()).appUrl, cleanUps);
    const { lock, onLost, advance, answered } = await lockThrough(proxy.url);
    await lock.acquire(forever);
    await answered(1);

    proxy.state.isSilent = true;
    const swallowed = once(proxy.server, "swallowed");
    advance(CHECK_MS);
    await swallowed;
    advance(LIMIT_MS - 1);
    await proxyTurn();
    expect(onLost).not.toHaveBeenCalled();
    advance(1);
    await vi.waitUntil(() => onLost.mock.calls.length > 0);
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  test("one that PostgreSQL ends is reported at once and only once", async () => {
    const database = await postgres.createDatabase();
    const { lock, onLost } = await lockThrough(database.appUrl);
    await lock.acquire(forever);
    await endLockConnection(database);
    // The clock stands still, so no check has found it.
    await vi.waitUntil(() => onLost.mock.calls.length > 0, { timeout: 60_000 });
    await proxyTurn();
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  test("a check that is answered keeps the lock", async () => {
    const database = await postgres.createDatabase();
    const { lock, onLost, advance, answered } = await lockThrough(database.appUrl);
    await lock.acquire(forever);
    for (let questions = 1; questions <= 3; questions += 1) {
      await answered(questions);
      advance(CHECK_MS);
      await answered(questions + 1);
      expect(onLost).not.toHaveBeenCalled();
      const { rows } = await database.app.execute(sql`
        select 1 from pg_stat_activity where pid = ${(await holders(database))[0]}
          and state = 'idle' and query ilike 'select 1'`);
      expect(rows).toHaveLength(1);
    }
    expect(await holders(database)).toHaveLength(1);
  });

  test("a silent server ends the wait of a standby", async () => {
    const database = await postgres.createDatabase();
    await otherWorker(database);
    const proxy = await proxyTo(database.appUrl, cleanUps);
    const { lock, advance, reached } = await lockThrough(proxy.url);
    const waiting = lock.acquire(forever);
    const failed = expect(waiting).rejects.toThrow("did not answer");
    await reached(RETRY_MS);
    proxy.state.isSilent = true;
    const swallowed = once(proxy.server, "swallowed");
    advance(RETRY_MS);
    await swallowed;
    advance(LIMIT_MS);
    await failed;
  });

  test("it is TLS 1.2 or higher, and the certificate is checked, as in the pool", async () => {
    const database = await postgres.createDatabase();
    const withAuthority = async (name: "authority" | "other-authority") => {
      const url = new URL(database.appUrl);
      // The certificate of the test server holds this name.
      url.hostname = "localhost";
      url.searchParams.set("sslmode", "verify-full");
      url.searchParams.set("sslrootcert", temporaryFile(await postgres.certificate(name)));
      return url.href;
    };
    const databaseUrl = await withAuthority("authority");
    const worker = runInProcess({ databaseUrl });
    await worker.said(LOCK_TAKEN);
    const { rows } = await worker.database.execute<{ pid: number; version: string }>(sql`
      select pid, version from pg_stat_ssl
      where ssl and (pid = pg_backend_pid() or pid = ${(await holders(database))[0]})`);
    expect(rows).toHaveLength(2);
    for (const { version } of rows) expect(["TLSv1.2", "TLSv1.3"]).toContain(version);

    await expect(lockThrough(await withAuthority("other-authority"))).rejects.toThrow(
      /certificate|issuer/,
    );
  });

  test("PostgreSQL frees the lock of a vanished host after 25 seconds", async () => {
    const database = await postgres.createDatabase();
    const client = new Client(lockSession(connectionOptions("worker", "test", database.appUrl)));
    cleanUps.push(() => client.end());
    await client.connect();
    // 10 seconds without a word, then 3 questions at intervals of 5 seconds.
    const { rows } = await drizzle(client).execute(sql`
      select name, setting from pg_settings where name like 'tcp_keepalives%' order by name`);
    expect(rows).toEqual([
      { name: "tcp_keepalives_count", setting: "3" },
      { name: "tcp_keepalives_idle", setting: "10" },
      { name: "tcp_keepalives_interval", setting: "5" },
    ]);
  });

  test("the release frees the lock and is no loss", async () => {
    const database = await postgres.createDatabase();
    const { lock, onLost } = await lockThrough(database.appUrl);
    await lock.acquire(forever);
    expect(await holders(database)).toHaveLength(1);
    await lock.release();
    await vi.waitFor(async () => expect(await holders(database)).toEqual([]));
    expect(onLost).not.toHaveBeenCalled();
  });
});

/** Lets everything run that is ready now. */
const proxyTurn = () => new Promise((resolve) => setImmediate(resolve));

describe.concurrent("two real processes", () => {
  /*
   * "Taking over" of R-033. The first one holds the lock, the second one stands by.
   */
  test.for([
    { event: "a lost lock connection ends the process", isLost: true, code: 1 },
    { event: "a holder that is killed with SIGKILL is replaced", signal: "SIGKILL", code: null },
    { event: "a rolling restart replaces the holder", signal: "SIGTERM", code: 0 },
  ] as const)(
    "$event, and exactly one worker continues",
    { timeout: REAL_TEST_MS },
    async (event, { onTestFinished: onFinished }) => {
      const database = await postgres.createDatabase();
      const settings = workerSettings(database.appUrl, temporaryFile(PLAIN_KEY, onFinished));
      const startWorker = () => startReal({ bundle: bundle(), settings, onFinished });

      const first = startWorker();
      await first.said(WORKING);
      const second = startWorker();
      await second.said(STANDBY);
      expect(await first.askHealth()).toEqual({ status: 200, body: { status: "ok" } });
      expect(await second.askHealth()).toEqual({ status: 200, body: { status: "standby" } });
      await leaveActiveJob(database);

      if ("signal" in event) first.child.kill(event.signal);
      else await endLockConnection(database);
      expect(await first.exited).toBe(event.code);
      const firstEnded = Date.now();

      await second.said(WORKING);
      expect(await second.timeOf(WORKING)).toBeGreaterThan(firstEnded);
      const waited = (await second.timeOf(WORKING)) - (await second.timeOf(LOCK_TAKEN));
      expect(waited).toBeGreaterThanOrEqual(TAKEOVER_MS - 5);
      expect(await holders(database)).toHaveLength(1);
      expect(JSON.stringify((await stateOfJob(database.app))?.output)).toContain("worker_stopped");
      expect(await second.askHealth()).toEqual({ status: 200, body: { status: "ok" } });
    },
  );
});
