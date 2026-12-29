import { asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { startSyncRun } from "@/features/sync/application";
import { createSyncRuns, type RunItemEnd } from "@/features/sync/application/runs";
import { runStore } from "@/features/sync/infrastructure/runs";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import type { Database } from "@/platform/db";
import { writeWithLock } from "@/platform/db/instance-lock";
import { apps, githubConnection, syncRunItems, syncRuns, usageEvents } from "@/platform/db/schema";
import {
  backendOf,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { tick } from "@/worker/handlers/tick";
import { activeInstance, inLock, LOCK, start } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { insertApp, present } from "./support/schema";
import { runInProcess } from "./support/worker";

/* What a run needs when no sync ends for it any more, and the locks that this takes. */

type RunRow = typeof syncRuns.$inferSelect;

const { generation } = LOCK;
const OK: RunItemEnd = { kind: "succeeded", durationMs: 900 };
const TAKEOVER_MS = 15_000;

const postgres = setupPostgres();
const runs = createSyncRuns(runStore);
let database: TestDatabase;
let db: Database;

beforeEach(async () => {
  database = await activeInstance(postgres);
  db = database.app;
});

async function newRun(kind: "import" | "refresh_all" | "refresh_app", appIds: readonly string[]) {
  const result = await inLock(db, (tx) => startSyncRun(tx, { kind, appIds }));
  return present(result.outcome === "written" ? result.value : null).runId;
}
const begin = async (appId: string, automatic: "scheduled" | "webhook" = "webhook") =>
  present(await runs.startItems(db, { appId, generation, automatic }));
const hide = (appId: string) =>
  db
    .update(apps)
    .set({ visibility: "hidden", hiddenAt: sql`now()` })
    .where(eq(apps.id, appId));
const runOf = async (runId: string): Promise<RunRow> =>
  present((await db.select().from(syncRuns).where(eq(syncRuns.id, runId)))[0]);
const itemsOf = (runId: string) =>
  db.select().from(syncRunItems).where(eq(syncRunItems.runId, runId));
const allRuns = () => db.select().from(syncRuns).orderBy(asc(syncRuns.trigger));

describe("at the start of the worker", () => {
  test("an automatic run that a killed worker left is stopped, and the app is not syncing any more", async () => {
    const [scheduled, webhook] = [await insertApp(database), await insertApp(database)];
    await begin(scheduled, "scheduled");
    await begin(webhook, "webhook");
    const isSyncing = async () =>
      (await readOverview(db, "visible")).apps.map((app) => app.isSyncing);
    expect(await isSyncing()).toEqual([true, true]);

    const worker = runInProcess({ databaseUrl: database.appUrl });
    await worker.reached(TAKEOVER_MS);
    worker.advance(TAKEOVER_MS);
    await worker.said("the worker works");

    const stopped = { status: "stopped", finishedAt: expect.any(Date) as Date };
    expect(await allRuns()).toMatchObject([stopped, stopped]);
    expect(await isSyncing()).toEqual([false, false]);
  });

  test("the runs of the owner go on", async () => {
    const appId = await insertApp(database);
    const imported = await newRun("import", [appId]);
    const refreshed = await newRun("refresh_app", [appId]);
    await begin(appId);
    const automatic = present((await begin(appId, "scheduled")).runs[0]).id;

    await runs.stopLeftRuns(db);

    expect(await runOf(imported)).toMatchObject({ status: "running", finishedAt: null });
    expect(await runOf(refreshed)).toMatchObject({ status: "running", finishedAt: null });
    expect(await runOf(automatic)).toMatchObject({ status: "stopped" });
    expect(await itemsOf(automatic)).toMatchObject([{ status: "waiting" }]);
    expect(await itemsOf(imported)).toMatchObject([{ status: "running" }]);
  });

  test("a run that has ended stays as it is", async () => {
    const items = await begin(await insertApp(database));
    await runs.endItems(db, items, OK);
    const before = await allRuns();

    await runs.stopLeftRuns(db);

    expect(await allRuns()).toEqual(before);
  });

  test("a purge that has an item does not hold it up", async () => {
    const appId = await insertApp(database);
    await begin(appId, "scheduled");

    await database.owner.transaction(async (purge) => {
      await purge.select().from(syncRunItems).for("update");
      await runs.stopLeftRuns(db);
    });

    expect(await allRuns()).toMatchObject([{ status: "stopped" }]);
  });

  test("a stop that waits for a deletion writes nothing", async () => {
    await begin(await insertApp(database));

    const { writer, tablesWithRows } = await deletionFirst(database, () => runs.stopLeftRuns(db));

    expect(writer.status).toBe("fulfilled");
    expect(tablesWithRows).toEqual([]);
  });
});

describe("a run whose last app was hidden or purged", () => {
  async function runTick() {
    const { jobs } = await start(database, "web");
    const context = { database: db, jobs, ticks: { finished: () => {} } };
    const { run } = tick(context as unknown as WorkerContext);
    const { signal } = new AbortController();
    await run(null, { jobId: "", signal, write: writeWithLock });
  }
  const events = async () =>
    (await db.select().from(usageEvents)).filter(({ event }) => event === "import_completed");

  // The tick starts no sync with too many permissions, but the end of a run needs none.
  test.each(["connected", "excess_permissions"] as const)(
    "the next tick ends it and records the import (%s)",
    async (status) => {
      await db.insert(githubConnection).values({ installationId: 1, status });
      const [done, hidden, purged] = [
        await insertApp(database),
        await insertApp(database),
        await insertApp(database),
      ];
      const imported = await newRun("import", [done, hidden, purged]);
      const refreshed = await newRun("refresh_app", [purged]);
      const running = await begin(done);
      await runs.endItems(db, running, OK);
      await hide(hidden);
      await db.delete(apps).where(eq(apps.id, purged));
      expect(await runOf(imported)).toMatchObject({ status: "running" });

      await runTick();
      await runTick();

      const counts = { status: "completed", total: 1, succeeded: 1, failed: 0 };
      expect(await runOf(imported)).toMatchObject(counts);
      expect(await runOf(refreshed)).toMatchObject({ status: "completed", total: 0 });
      expect(await events()).toMatchObject([{ fields: { repo_count: 1, failed_count: 0 } }]);
    },
  );

  test("the end in a tick that waits for a deletion writes nothing", async () => {
    const appId = await insertApp(database);
    await newRun("import", [appId]);
    await hide(appId);

    const { writer, tablesWithRows } = await deletionFirst(database, () =>
      runs.endFinished(db, generation),
    );

    expect(writer.status).toBe("fulfilled");
    expect(tablesWithRows).toEqual([]);
  });

  test("the end in a tick that has the lock first leaves nothing", async () => {
    const appId = await insertApp(database);
    await newRun("refresh_app", [appId]);
    await hide(appId);

    const { tablesWithRows } = await writerFirst(database, syncRunItems, () =>
      runs.endFinished(db, generation),
    );

    expect(tablesWithRows).toEqual([]);
  });
});

test("a hidden app leaves the items of a run at once", async () => {
  const [shown, hidden] = [await insertApp(database), await insertApp(database)];
  const runId = await newRun("refresh_all", [shown, hidden]);

  await hide(hidden);

  const { run } = present(await runs.read(db, runId));
  expect(run.items.map(({ appId }) => appId)).toEqual([shown]);
});

describe("the locks", () => {
  test("a run that another end holds is left to it", async () => {
    const appId = await insertApp(database);
    const runId = await newRun("refresh_app", [appId]);
    await hide(appId);

    await database.owner.transaction(async (other) => {
      await other.select().from(syncRuns).for("no key update");
      await runs.endFinished(db, generation);
    });
    expect(await runOf(runId)).toMatchObject({ status: "queued" });

    await runs.endFinished(db, generation);
    expect(await runOf(runId)).toMatchObject({ status: "completed" });
  });

  test("an end does not wait for an item that a purge has", async () => {
    const appId = await insertApp(database);
    const runId = await newRun("refresh_app", [appId]);
    await hide(appId);

    await database.owner.transaction(async (purge) => {
      await purge.select().from(syncRunItems).for("update");
      await runs.endFinished(db, generation);
    });

    expect(await runOf(runId)).toMatchObject({ status: "completed", total: 0 });
  });

  test("a run does not end while a result is stored in it", async () => {
    const appId = await insertApp(database);
    const runId = await newRun("refresh_app", [appId]);
    const items = await begin(appId);
    // The sync still has a result, but the run has nothing left to do.
    await hide(appId);

    const ending = await database.owner.transaction(async (barrier) => {
      await barrier.select().from(syncRunItems).for("update");
      const storing = track(runs.endItems(db, items, OK));
      await waitBehind(database.owner, await backendOf(barrier), storing, "wait for the item");
      await runs.endFinished(db, generation);
      return storing;
    });

    expect(await ending.settled).toEqual({ status: "fulfilled", value: true });
    expect(await runOf(runId)).toMatchObject({ status: "completed", total: 1, succeeded: 1 });
  });

  // Two syncs that work for the same runs would otherwise each hold one and wait for the other.
  test.each(["start", "end"] as const)("the %s of a sync takes the runs by ID", async (part) => {
    const appId = await insertApp(database);
    const [low, high] = [
      "10000000-0000-4000-8000-000000000000",
      "f0000000-0000-4000-8000-000000000000",
    ];
    // PostgreSQL finds the high one first.
    for (const [id, scope] of [
      [high, "all"],
      [low, "app"],
    ] as const) {
      await db
        .insert(syncRuns)
        .values({ id, trigger: "manual", scope, status: "queued", total: 1 });
      await db.insert(syncRunItems).values({ runId: id, appId, status: "waiting" });
    }
    const items = part === "end" ? await begin(appId) : undefined;

    const working = await database.owner.transaction(async (barrier) => {
      const lockRun = (id: string) =>
        barrier
          .select()
          .from(syncRuns)
          .where(eq(syncRuns.id, id))
          .for("no key update", { skipLocked: true });
      await lockRun(low);
      const work = track<unknown>(items ? runs.endItems(db, items, OK) : begin(appId));
      await waitBehind(database.owner, await backendOf(barrier), work, "wait for the first run");
      expect(await lockRun(high)).toHaveLength(1);
      return work;
    });

    expect(await working.settled).toMatchObject({ status: "fulfilled" });
  });
});
