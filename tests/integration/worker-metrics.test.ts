import { createPrivateKey, randomBytes } from "node:crypto";
import { once } from "node:events";
import { eq, sql } from "drizzle-orm";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { HOUR, startSyncWorld } from "./support/app-sync";
import { storeFreshnessCheck } from "@/features/usage/infrastructure/freshness";
import { readConfig } from "@/platform/config";
import { openDatabase } from "@/platform/db";
import { apps, rateLimitState, syncPauses, usageDailyStats } from "@/platform/db/schema";
import { createLogger } from "@/platform/logging";
import { createSealedAppKey } from "@/platform/seal";
import { systemClock, type WorkerContext } from "@/worker/context";
import { metricsReader, readOldestSyncAge, startMetrics } from "@/worker/metrics";
import { activeInstance, LOCK, queue, start } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { proxyTo, type CleanUps } from "./support/proxy";
import { newApp } from "./support/schema";
import { manualClock, startReal, temporaryFile, workerSettings } from "./support/worker";
import { setupBundle } from "./support/worker-bundle";

type Pause = typeof syncPauses.$inferInsert;
type AppValues = Partial<typeof apps.$inferInsert>;

const postgres = setupPostgres();
const bundle = setupBundle();

const REAL_TEST_MS = 300_000;
/** Of the pool, for a connection in use (platform/db). */
const CHECKOUT_LIMIT_MS = 35_000;
const UNTIL = { timeout: 60_000, interval: 100 };
const MINUTE = 60_000;
const NOW = new Date("2026-12-29T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE);
const synced = (minutes: number, more: AppValues = {}): AppValues => ({
  lastSyncedAt: ago(minutes),
  ...more,
});
const pause = (kind: Pause["kind"], from: number, until?: number): Pause => ({
  kind,
  startedAt: ago(from),
  endedAt: until === undefined ? null : ago(until),
});

/** The values by name and labels, without comments. */
const valuesOf = (text: string): Record<string, number> =>
  Object.fromEntries(
    text
      .split("\n")
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const end = line.lastIndexOf(" ");
        return [line.slice(0, end), Number(line.slice(end))];
      }),
  );

test(
  "a sync against the fake changes every metric on /metrics of the real entry point",
  { timeout: REAL_TEST_MS },
  async () => {
    const world = await startSyncWorld(postgres, 2);
    const { app, control, jobs, fake } = world;
    // Not due for the whole test. A time more than one period away would count as wrong, and so as due.
    const later = { nextSyncAt: new Date(Date.now() + 10 * MINUTE) };
    await world.owner.update(apps).set({ ...later, lastSyncedAt: new Date(Date.now() - HOUR) });

    const encryptionKey = randomBytes(32).toString("base64");
    const keyFile = `${temporaryFile("")}.sealed`;
    createSealedAppKey(keyFile, createPrivateKey(fake.credentials.privateKey), encryptionKey);
    const worker = startReal({
      bundle: bundle(),
      settings: {
        ...workerSettings(world.database.appUrl, keyFile),
        APP_ENCRYPTION_KEY: encryptionKey,
        GITHUB_APP_ID: fake.credentials.appId,
        GITHUB_API_URL: fake.urls.api,
      },
    });
    await worker.said("the worker works");
    const { port } = await worker.said("the health server listens");
    const ask = async () => {
      const answer = await fetch(`http://127.0.0.1:${String(port)}/metrics`);
      expect(answer.status).toBe(200);
      return answer.text();
    };
    const scrape = async () => valuesOf(await ask());

    const before = await scrape();
    expect(before["sync_age_seconds_max"]).toBeGreaterThan(3_590);
    expect(before).toMatchObject({
      'sync_duration_seconds_count{trigger="webhook"}': 0,
      'sync_failures_total{trigger="webhook"}': 0,
      'github_requests_total{status="2xx"}': 0,
      'github_requests_total{status="4xx"}': 0,
      'github_budget_used_ratio{resource="rest"}': 0,
      'job_queue_depth{queue="app-sync"}': 0,
    });
    expect(before).not.toHaveProperty("github_not_modified_ratio");

    // The second job for the same app waits for the first one.
    const repository = world.repositoryOf(0);
    const { id: slow } = control.addFault({
      match: { kind: "repository", repository },
      effect: { type: "delay", ms: 8_000 },
      times: 1,
    });
    await queue(jobs, app, world.appIdOf(0), "webhook");
    await vi.waitFor(() => expect(world.sent("repository")).toHaveLength(1), UNTIL);
    await queue(jobs, app, world.appIdOf(0), "webhook");
    await vi.waitFor(async () => {
      expect((await scrape())['job_queue_depth{queue="app-sync"}']).toBe(1);
    }, UNTIL);
    await vi.waitFor(async () => {
      expect((await scrape())['sync_duration_seconds_count{trigger="webhook"}']).toBe(2);
    }, UNTIL);
    control.removeFault({ id: slow });

    control.addFault({
      match: { kind: "repository", repository: world.repositoryOf(1) },
      effect: { type: "answer", status: 404 },
    });
    await queue(jobs, app, world.appIdOf(1), "webhook");
    await vi.waitFor(async () => {
      expect((await scrape())['sync_failures_total{trigger="webhook"}']).toBe(1);
    }, UNTIL);
    // Only the first app decides now.
    await world.setApp({ visibility: "hidden", hiddenAt: new Date() }, 1);

    const text = await ask();
    const after = valuesOf(text);
    expect(after["sync_age_seconds_max"]).toBeLessThan(120);
    expect(after['github_requests_total{status="2xx"}']).toBeGreaterThan(0);
    expect(after['github_requests_total{status="4xx"}']).toBeGreaterThan(0);
    expect(after["github_not_modified_ratio"]).toBeGreaterThan(0);
    expect(after['github_budget_used_ratio{resource="rest"}']).toBeGreaterThan(0);
    expect(after['job_queue_depth{queue="app-sync"}']).toBe(0);

    // No name, no ID and no token of the instance.
    expect(text).not.toMatch(/gh[a-z]_|eyJ/);
    for (const { id, ownerLogin, name } of await app.select().from(apps))
      for (const secret of [id, ownerLogin, name]) expect(text).not.toContain(secret);
  },
);

describe("sync_age_seconds_max", () => {
  async function setUp(portfolio: readonly AppValues[], pauses: readonly Pause[] = []) {
    const database = await activeInstance(postgres);
    const { app } = database;
    if (portfolio.length > 0) await app.insert(apps).values(portfolio.map((one) => newApp(one)));
    if (pauses.length > 0) await app.insert(syncPauses).values([...pauses]);
    return database;
  }
  const minutesOf = async (portfolio: readonly AppValues[], pauses: readonly Pause[] = []) => {
    const seconds = await readOldestSyncAge((await setUp(portfolio, pauses)).app, NOW);
    return seconds === null ? null : seconds / 60;
  };

  test("is that of the oldest visible app", async () => {
    const hidden = { visibility: "hidden", hiddenAt: ago(1) } as const;
    expect(await minutesOf([synced(5), synced(42), synced(90, hidden)])).toBe(42);
  });

  test("a new installation has none: without apps, or with apps that were never synced", async () => {
    expect(await minutesOf([])).toBeNull();
    expect(await minutesOf([{}, {}])).toBeNull();
    expect(await minutesOf([{}, synced(3)])).toBe(3);
  });

  test("leaves out the time of a pause by GitHub, of an outage and of a stop, and counts overlaps once", async () => {
    expect(await minutesOf([synced(50)], [pause("rate_limit", 45)])).toBe(5);
    expect(await minutesOf([synced(50)], [pause("outage", 45, 5)])).toBe(10);
    expect(await minutesOf([synced(50)], [pause("worker_stop", 45, 5)])).toBe(10);
    const overlap = [pause("outage", 45, 20), pause("worker_stop", 30, 10)];
    expect(await minutesOf([synced(50)], overlap)).toBe(15);
    // It ended between the syncs of two apps, so it counts for the first one only.
    const between = [pause("outage", 40, 30)];
    expect(await minutesOf([synced(50), synced(20)], between)).toBe(40);
    expect(await minutesOf([synced(32), synced(29)], between)).toBe(30);
    // Only the part since the sync, and another app may now be the oldest.
    expect(await minutesOf([synced(20)], [pause("outage", 60, 15)])).toBe(15);
    expect(await minutesOf([synced(50), synced(12)], [pause("outage", 48, 13)])).toBe(15);
  });

  test("a delay by DevBoard's own budget counts", async () => {
    const { app } = await setUp([synced(50)]);
    const resetAt = new Date(Date.now() + HOUR);
    const all = { resource: "rest", limit: 5_000, used: 2_500, resetAt } as const;
    await app.insert(rateLimitState).values(all);
    expect(await readOldestSyncAge(app, NOW)).toBe(50 * 60);
  });

  test("a sync that starts after the clock of the database has the age 0", async () => {
    expect(await minutesOf([synced(-1)], [pause("outage", 5, 1)])).toBe(0);
    expect(await minutesOf([synced(-1)], [pause("outage", 5)])).toBe(0);
  });

  test("a pause that starts after the clock of the database does not count yet", async () => {
    expect(await minutesOf([synced(20)], [pause("outage", -2)])).toBe(20);
  });

  test("agrees with the stored check of FR-23", async () => {
    // Fixed, so that a run can be repeated.
    let state = 7;
    const below = (limit: number) => {
      state = (state * 48_271) % 2_147_483_647;
      return state % limit;
    };
    const { app, owner } = await setUp([]);
    const seen = new Set<string>();
    for (let round = 0; round < 60; round += 1) {
      await owner.delete(syncPauses);
      await owner.delete(usageDailyStats);
      await owner.delete(apps);
      const portfolio = Array.from({ length: 1 + below(3) }, () => synced(below(60)));
      await app.insert(apps).values(portfolio.map((one) => newApp(one)));
      const pauses = Array.from({ length: below(4) }, () => {
        const from = 1 + below(70);
        return pause(below(2) ? "outage" : "worker_stop", from, below(4) ? below(from) : undefined);
      });
      if (pauses.length > 0) await app.insert(syncPauses).values(pauses);

      await storeFreshnessCheck(app, { generation: LOCK.generation, now: NOW });
      const [passed] = await app
        .select()
        .from(usageDailyStats)
        .where(eq(usageDailyStats.metric, "freshness_passed"));
      const age = await readOldestSyncAge(app, NOW);
      expect(age, `round ${round}`).not.toBeNull();
      expect((age ?? 0) <= 15 * 60, `round ${round}: ${age}`).toBe(passed?.value === 1);
      seen.add(`${passed?.value === 1}, ${pauses.length > 0}`);
    }
    expect(seen.size).toBe(4);
  });
});

describe("the values of the database", () => {
  async function working() {
    const database = await activeInstance(postgres);
    await start(database, "web");
    const log = createLogger(() => {});
    const stop = await startMetrics({
      database: database.app,
      clock: systemClock,
      log,
    } as unknown as WorkerContext);
    onTestFinished(() => stop());
    return { ...database, scrape: async () => valuesOf((await metricsReader()?.())?.text ?? "") };
  }
  const REST = 'github_budget_used_ratio{resource="rest"}';

  test("the used share is 0 after the end of the hour, and has no value without a row", async () => {
    const { app, owner, scrape } = await working();
    expect(await scrape()).not.toHaveProperty([REST]);
    const row = { limit: 5_000, used: 3_000, resetAt: new Date(Date.now() + HOUR) };
    await app.insert(rateLimitState).values({ resource: "rest", ...row });
    expect((await scrape())[REST]).toBe(0.6);
    for (const resetAt of [new Date(Date.now() - 1), null]) {
      await app.update(rateLimitState).set({ resetAt });
      expect((await scrape())[REST]).toBe(0);
    }
    await app.update(rateLimitState).set({ limit: 0 });
    expect(await scrape()).not.toHaveProperty([REST]);
    await owner.delete(rateLimitState);
    expect(await scrape()).not.toHaveProperty([REST]);
  });

  test("a silent database gives no metrics at the limit, and the next question gets them again", async () => {
    const { appUrl } = await activeInstance(postgres);
    const cleanUps: CleanUps = [];
    const proxy = await proxyTo(appUrl, cleanUps);
    const config = readConfig("worker", workerSettings(proxy.url, temporaryFile("not read")));
    const database = openDatabase("worker", config);
    const time = manualClock();
    const log = createLogger(() => {});
    const { clock } = time;
    const stop = await startMetrics({ database, clock, log } as unknown as WorkerContext);
    onTestFinished(async () => {
      await stop();
      proxy.disconnect();
      await database.$client.end();
      for (const cleanUp of cleanUps.toReversed()) await cleanUp();
    });
    const read = async () => metricsReader()?.();
    await start({ app: database } as TestDatabase, "web");
    expect(await read()).toBeDefined();

    proxy.state.isSilent = true;
    const answer = read();
    await time.reached(9_000);
    time.advance(9_000);
    expect(await answer).toBeUndefined();
    proxy.state.isSilent = false;
    expect(await read()).toBeDefined();
  });

  test("two measurements that hang block the next ones only until the pool ends their connections", async () => {
    const made = await activeInstance(postgres);
    await start(made, "web");
    const cleanUps: CleanUps = [];
    const proxy = await proxyTo(made.appUrl, cleanUps);
    const config = readConfig("worker", workerSettings(proxy.url, temporaryFile("not read")));
    const database = openDatabase("worker", config);
    const time = manualClock();
    const parts = { database, clock: time.clock, log: createLogger(() => {}) };
    const stop = await startMetrics(parts as unknown as WorkerContext);
    onTestFinished(async () => {
      vi.useRealTimers();
      await stop();
      proxy.disconnect();
      await database.$client.end();
      for (const cleanUp of cleanUps.toReversed()) await cleanUp();
    });
    const read = async () => metricsReader()?.();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (let hanging = 1; hanging <= 2; hanging += 1) {
      // Opens a connection first, because one that cannot be opened fails soon.
      await database.execute(sql`select 1`);
      const swallowed = once(proxy.server, "swallowed");
      proxy.state.isSilent = true;
      const answer = read();
      await swallowed;
      time.advance(9_000);
      expect(await answer).toBeUndefined();
      proxy.state.isSilent = false;
    }
    expect(await read()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(CHECKOUT_LIMIT_MS);
    expect(await read()).toBeDefined();
  });

  test("the depth counts the jobs that wait, also for a new attempt, and no others", async () => {
    const { owner, scrape } = await working();
    const states = ["created", "retry", "active", "completed", "failed", "cancelled"] as const;
    for (const state of states)
      await owner.execute(sql`
        insert into pgboss.job (name, state, policy) values ('star-backfill', ${state}, 'standard')`);
    expect((await scrape())['job_queue_depth{queue="star-backfill"}']).toBe(2);
  });
});
