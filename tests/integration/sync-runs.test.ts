import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { startSyncRun } from "@/features/sync/application";
import { createSyncRuns, type RunItemEnd } from "@/features/sync/application/runs";
import { readWaitingItems } from "@/features/sync/application/waiting-items";
import { runStore } from "@/features/sync/infrastructure/runs";
import { recordUsageEvent } from "@/features/usage/application";
import type * as RecordEvent from "@/features/usage/application/ports/record-event";
import type { Database } from "@/platform/db";
import { writeWithLock } from "@/platform/db/instance-lock";
import {
  apps,
  githubConnection,
  rateLimitState,
  syncRunItems,
  syncRuns,
  usageEvents,
} from "@/platform/db/schema";
import { JOBS } from "@/platform/jobs";
import {
  deletionFirst,
  track,
  waitBehind,
  backendOf,
  writerFirst,
} from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { tick } from "@/worker/handlers/tick";
import { activeInstance, inLock, jobRows, LOCK, start, startRaw } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { insertApp, present } from "./support/schema";

vi.mock("@/features/usage/application/ports/record-event", async (importOriginal) => {
  const original = await importOriginal<typeof RecordEvent>();
  return { recordUsageEvent: vi.fn(original.recordUsageEvent) };
});

type Kind = Parameters<typeof startSyncRun>[1]["kind"];

const NO_ID = "00000000-0000-4000-8000-000000000000";
const { generation } = LOCK;
const LATER = new Date("2030-01-01T14:00:00Z");
const OK: RunItemEnd = { kind: "succeeded", durationMs: 900 };
const FAILED: RunItemEnd = { kind: "failed", errorCode: "github_error", durationMs: 800 };
const NO_ROOM: RunItemEnd = { kind: "deferred", reason: "budget", expectedAt: LATER };

const postgres = setupPostgres();
const runs = createSyncRuns(runStore);
let database: TestDatabase;
let db: Database;

beforeEach(async () => {
  vi.mocked(recordUsageEvent).mockClear();
  database = await activeInstance(postgres);
  db = database.app;
});

/** Visible apps, in the order of their names. */
async function addApps(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) ids.push(await insertApp(database, { name: `app-${n}` }));
  return ids;
}
async function startRun(kind: Kind, appIds: readonly string[]) {
  const result = await inLock(db, (tx) => startSyncRun(tx, { kind, appIds }));
  if (result.outcome !== "written") throw new Error(result.reason);
  return result.value;
}
const newRun = async (kind: Kind, appIds: readonly string[]) =>
  present(await startRun(kind, appIds)).runId;
async function retry(runId: string) {
  const result = await inLock(db, (tx) => runs.retry(tx, runId));
  return result.outcome === "written" ? result.value : result;
}
const begin = (appId: string, automatic: "scheduled" | "webhook" = "webhook") =>
  runs.startItems(db, { appId, generation, automatic });
/** One sync of an app, from its start to its end. A sync that succeeds has stored the app. */
async function sync(appId: string, end: RunItemEnd, automatic?: "scheduled" | "webhook") {
  const running = present(await begin(appId, automatic));
  await runs.endItems(db, running, end, end.kind === "succeeded");
}
const read = async (runId: string) => present(await runs.read(db, runId)).run;
const itemOf = async (runId: string, appId: string) =>
  present((await read(runId)).items.find((item) => item.appId === appId));
const allRuns = () => db.select().from(syncRuns).orderBy(syncRuns.startedAt);
const hide = (appId: string) =>
  db
    .update(apps)
    .set({ visibility: "hidden", hiddenAt: sql`now()` })
    .where(eq(apps.id, appId));
const remove = (appId: string) => db.delete(apps).where(eq(apps.id, appId));
const waiting = async () => {
  const result = await inLock(db, readWaitingItems);
  return result.outcome === "written" ? result.value : [];
};
const events = () => db.select().from(usageEvents);

describe("progress and result", () => {
  test("counts add up", async () => {
    const [first, second, third] = (await addApps(3)) as [string, string, string];
    const runId = await newRun("refresh_all", [first, second, third]);
    expect(await read(runId)).toMatchObject({ status: "queued", total: 3, finishedAt: null });

    await begin(first);
    expect(await read(runId)).toMatchObject({ status: "running", succeeded: 0, failed: 0 });
    expect(await itemOf(runId, first)).toMatchObject({ status: "running" });

    await sync(first, OK);
    await sync(second, FAILED);
    expect(await read(runId)).toMatchObject({ status: "running", succeeded: 1, failed: 1 });
    await sync(third, OK);

    const { startedAt, finishedAt, items, ...run } = await read(runId);
    expect(run).toEqual({
      ...{ id: runId, kind: "refresh_all", status: "completed" },
      ...{ total: 3, succeeded: 2, failed: 1 },
    });
    expect(Date.parse(present(finishedAt))).toBeGreaterThanOrEqual(Date.parse(startedAt));
    const none = { errorCode: null, deferredReason: null, expectedAt: null };
    expect(items).toEqual([
      {
        ...{ appId: second, name: "some-owner/app-2", status: "failed", ...none },
        ...{ errorCode: "github_error", durationMs: 800 },
      },
      { appId: first, name: "some-owner/app-1", status: "succeeded", ...none, durationMs: 900 },
      { appId: third, name: "some-owner/app-3", status: "succeeded", ...none, durationMs: 900 },
    ]);
  });

  test("items that need attention come first, and at most 200", async () => {
    const ids = await addApps(204);
    const [done, failed, late, busy] = ids as [string, string, string, string];
    const runId = await newRun("import", ids);
    await sync(done, OK);
    await sync(failed, FAILED);
    await sync(late, NO_ROOM);
    await begin(busy);

    const { items } = await read(runId);

    expect(items).toHaveLength(200);
    expect(items.slice(0, 3).map(({ appId }) => appId)).toEqual([failed, busy, late]);
    expect(items.at(-1)?.status).toBe("waiting");
  });

  test("an end that comes twice counts once", async () => {
    const [app, other] = (await addApps(2)) as [string, string];
    const runId = await newRun("refresh_all", [app, other]);
    const items = present(await begin(app));

    await runs.endItems(db, items, OK);
    await runs.endItems(db, items, FAILED);

    expect(await read(runId)).toMatchObject({ status: "running", succeeded: 1, failed: 0 });
  });

  test("one sync ends the items of every run that waits for the app", async () => {
    const [app, other] = (await addApps(2)) as [string, string];
    const imported = await newRun("import", [app, other]);
    const refreshed = await newRun("refresh_app", [app]);

    const items = present(await begin(app));
    expect(items).toMatchObject({ appId: app, generation, trigger: "manual" });
    // The owner asks again while the sync runs. That request needs the next one.
    const all = await newRun("refresh_all", [app]);
    await runs.endItems(db, items, OK);

    expect(await read(imported)).toMatchObject({ status: "running", succeeded: 1 });
    expect(await read(refreshed)).toMatchObject({ status: "completed", kind: "refresh_app" });
    expect(await read(all)).toMatchObject({ status: "queued", succeeded: 0 });
  });

  test("a run ends without the apps that were deleted or hidden meanwhile", async () => {
    const [kept, deleted, hidden, unrelated] = (await addApps(4)) as [
      string,
      string,
      string,
      string,
    ];
    const runId = await newRun("import", [kept, deleted, hidden]);
    const left = await newRun("refresh_app", [deleted]);
    await remove(deleted);
    await sync(kept, FAILED);
    expect(await read(runId)).toMatchObject({ status: "running", total: 3 });
    // No item of the import ends any more, so the end of another sync has to find it.
    await hide(hidden);
    await sync(unrelated, OK, "scheduled");

    expect(await read(runId)).toMatchObject({ status: "completed", total: 1, failed: 1 });
    expect((await read(runId)).items.map(({ appId }) => appId)).toEqual([kept]);
    expect(await read(left)).toMatchObject({ status: "completed", total: 0 });
  });

  test("the time of the answer is that of the database", async () => {
    const runId = await newRun("refresh_all", await addApps(1));
    const { rows } = await db.execute<{ now: string }>(sql`select clock_timestamp()::text as now`);

    const { serverTime } = present(await runs.read(db, runId));

    expect(serverTime.getTime()).toBeGreaterThanOrEqual(Date.parse(present(rows[0]).now) - 1);
    expect(serverTime.getTime()).toBeLessThan(Date.parse(present(rows[0]).now) + 60_000);
  });

  test("an unknown run is not found, whatever its ID looks like", async () => {
    expect(await runs.read(db, NO_ID)).toBeNull();
    expect(await runs.read(db, "no-uuid")).toBeNull();
  });
});

describe("a start", () => {
  test("a repeated start returns the active run", async () => {
    const [app, other] = (await addApps(2)) as [string, string];
    for (const kind of ["import", "refresh_all", "refresh_app"] as const) {
      const first = present(await startRun(kind, [app]));
      expect(first).toEqual({ runId: first.runId, isNew: true, appIds: [app] });
      const again = { runId: first.runId, isNew: false, appIds: [] };
      expect(await startRun(kind, [app])).toEqual(again);
      await begin(app);
      expect(await startRun(kind, [app])).toEqual(again);
    }
    expect(await startRun("refresh_app", [other])).toMatchObject({ isNew: true });
    expect(await allRuns()).toHaveLength(4);

    await sync(app, OK);
    expect(await startRun("import", [app])).toMatchObject({ isNew: true });
  });

  test("two starts at the same moment give one run", async () => {
    const [app] = (await addApps(1)) as [string];
    const outcome = await inLock(db, async (tx) => {
      const first = present(await startSyncRun(tx, { kind: "refresh_all", appIds: [app] }));
      const second = track(startRun("refresh_all", [app]));
      await waitBehind(database.owner, await backendOf(tx), second, "wait for the first start");
      return { first, second };
    });
    if (outcome.outcome !== "written") throw new Error(outcome.reason);
    const { first, second } = outcome.value;

    expect(await second.settled).toMatchObject({
      status: "fulfilled",
      value: { runId: first.runId, isNew: false },
    });
    expect(await allRuns()).toHaveLength(1);
  });

  test("only visible apps are in the run, once, and without one there is none", async () => {
    const [shown, hidden] = (await addApps(2)) as [string, string];
    await hide(hidden);

    expect(await startRun("refresh_all", [hidden, NO_ID])).toBeNull();
    expect(await startRun("refresh_all", [])).toBeNull();
    expect(await startRun("refresh_all", [shown, hidden, shown])).toMatchObject({
      appIds: [shown],
    });
    expect((await allRuns()).map(({ total }) => total)).toEqual([1]);
  });

  test("the apps come in the order of their IDs, for the jobs", async () => {
    const ids = await addApps(8);

    const { appIds } = present(await startRun("import", ids));

    expect(appIds).toEqual(ids.toSorted());
  });

  test("a run whose last app was deleted does not stop the next start", async () => {
    const [app, other] = (await addApps(2)) as [string, string];
    await newRun("import", [app]);
    await remove(app);

    expect(await startRun("import", [other])).toMatchObject({ isNew: true });
  });
});

describe("a refresh by the owner", () => {
  async function refresh(appId?: string) {
    const result = await inLock(db, (tx) => runs.refresh(tx, appId));
    return result.outcome === "written" ? result.value : result;
  }

  test("all apps means every visible one, in the order of their IDs", async () => {
    const [first, second, hidden] = (await addApps(3)) as [string, string, string];
    await hide(hidden);

    const started = present(await refresh());

    expect(started).toMatchObject({ isNew: true, appIds: [first, second].toSorted() });
    expect(await read((started as { runId: string }).runId)).toMatchObject({ kind: "refresh_all" });
    expect(await refresh()).toEqual({ ...started, isNew: false, appIds: [] });
  });

  test("one app gets a run of its own, and one that is unknown or hidden gets none", async () => {
    const [appId, hidden] = (await addApps(2)) as [string, string];
    await hide(hidden);

    const started = present(await refresh(appId)) as { runId: string };
    expect(await read(started.runId)).toMatchObject({ kind: "refresh_app", total: 1 });

    for (const unknown of [hidden, NO_ID, "no-uuid", "", "\0"]) {
      expect(await refresh(unknown)).toBeNull();
    }
  });
});

describe("a retry", () => {
  test("retry takes only failed apps", async () => {
    const [good, bad] = (await addApps(2)) as [string, string];
    const runId = await newRun("import", [good, bad]);
    await sync(good, OK);
    expect(await retry(runId)).toEqual({ runId, isNew: false, appIds: [] });
    await sync(bad, FAILED);

    const again = present(await retry(runId)) as { runId: string };

    expect(again).toMatchObject({ isNew: true, appIds: [bad] });
    expect(await read(again.runId)).toMatchObject({ kind: "import", status: "queued", total: 1 });
    expect(await retry(runId)).toMatchObject({ runId: again.runId, isNew: false });
  });

  test("a stopped run goes on with what it did not reach", async () => {
    const [good, bad, left] = (await addApps(3)) as [string, string, string];
    const runId = await newRun("import", [good, bad, left]);
    await sync(good, OK);
    await sync(bad, FAILED);
    await db.update(syncRuns).set({ status: "stopped", finishedAt: sql`now()` });

    expect(await retry(runId)).toMatchObject({ isNew: true, appIds: [bad, left].toSorted() });
  });

  test("nothing to retry gives no run", async () => {
    const [app] = (await addApps(1)) as [string];
    const runId = await newRun("refresh_app", [app]);
    await sync(app, OK);
    await sync(app, FAILED, "scheduled");
    const automatic = present((await allRuns()).find(({ trigger }) => trigger === "scheduled"));

    for (const id of [runId, automatic.id, NO_ID, "no-uuid"]) expect(await retry(id)).toBeNull();
  });
});

describe("an item without a result", () => {
  test("a deferred item has a reason and a time", async () => {
    const [app] = (await addApps(1)) as [string];
    const runId = await newRun("refresh_app", [app]);

    await sync(app, NO_ROOM);

    expect(await read(runId)).toMatchObject({ status: "running", succeeded: 0, failed: 0 });
    expect(await itemOf(runId, app)).toMatchObject({
      status: "deferred",
      deferredReason: "budget",
      expectedAt: LATER.toISOString(),
      durationMs: null,
    });

    await begin(app);
    expect(await itemOf(runId, app)).toMatchObject({
      ...{ status: "running", deferredReason: null, expectedAt: null },
    });
  });

  test("in an outage a refresh fails at once and an import waits", async () => {
    const [app] = (await addApps(1)) as [string];
    const [imported, refreshed] = [
      await newRun("import", [app]),
      await newRun("refresh_app", [app]),
    ];

    await sync(app, { kind: "outage", durationMs: 5 });

    expect(await itemOf(refreshed, app)).toMatchObject({
      ...{ status: "failed", errorCode: "github_unavailable" },
    });
    expect(await read(refreshed)).toMatchObject({ status: "completed", failed: 1 });
    expect(await itemOf(imported, app)).toMatchObject({ status: "waiting", errorCode: null });
    expect(await waiting()).toEqual([{ appId: app, priority: "import" }]);
  });

  test("a sync that was interrupted waits again", async () => {
    const [app] = (await addApps(1)) as [string];
    const runId = await newRun("refresh_app", [app]);
    await sync(app, NO_ROOM);

    await sync(app, { kind: "interrupted" });

    expect(await itemOf(runId, app)).toMatchObject({
      ...{ status: "waiting", deferredReason: null, expectedAt: null },
    });
    expect(await waiting()).toEqual([{ appId: app, priority: "manual" }]);
  });

  test("an automatic sync without a result stops, and nobody starts it again", async () => {
    const [app] = (await addApps(1)) as [string];
    for (const automatic of ["scheduled", "webhook"] as const) await sync(app, NO_ROOM, automatic);

    const stored = await allRuns();
    expect(stored.map(({ status, trigger }) => [trigger, status])).toEqual([
      ["scheduled", "stopped"],
      ["webhook", "stopped"],
    ]);
    expect(stored.every(({ finishedAt }) => finishedAt !== null)).toBe(true);
    expect(await waiting()).toEqual([]);
  });
});

describe("items that wait", () => {
  test("the one that waits longest goes first, once per app, with its highest priority", async () => {
    const [early, both, late, gone, done] = (await addApps(5)) as [
      string,
      string,
      string,
      string,
      string,
    ];
    await newRun("refresh_app", [late]);
    const runId = await newRun("import", [early, both, gone, done]);
    await newRun("refresh_app", [both]);
    await db
      .update(syncRuns)
      .set({ startedAt: sql`now() - interval '1 hour'` })
      .where(eq(syncRuns.id, runId));
    await sync(done, OK);
    await hide(gone);

    const items = await waiting();

    expect(items.slice(0, 2).toSorted((a) => (a.appId === early ? -1 : 1))).toEqual([
      { appId: early, priority: "import" },
      { appId: both, priority: "manual" },
    ]);
    expect(items.slice(2)).toEqual([{ appId: late, priority: "manual" }]);
  });

  test("an item whose worker stopped waits again, and one with a job does not", async () => {
    const [app] = (await addApps(1)) as [string];
    const { jobs } = await start(database, "web");
    const runId = await newRun("import", [app]);
    await inLock(db, (tx) => jobs.send(tx, JOBS.appSync, { appId: app }, { priority: "import" }));
    expect(await waiting()).toEqual([]);

    const boss = await startRaw(database);
    const [job] = await boss.fetch("app-sync");
    await begin(app);
    expect(await waiting()).toEqual([]);

    await boss.fail("app-sync", present(job).id);
    expect(await waiting()).toEqual([{ appId: app, priority: "import" }]);

    await sync(app, OK);
    expect(await read(runId)).toMatchObject({ status: "completed", succeeded: 1 });
    expect(await waiting()).toEqual([]);
  });

  test("the tick queues a waiting item when there is room", async () => {
    // Due in an hour, so that only the item brings the app into the queue.
    const appId = await insertApp(database, { nextSyncAt: new Date(Date.now() + 3_600_000) });
    const { jobs } = await start(database, "web");
    const runId = await newRun("refresh_app", [appId]);
    await sync(appId, NO_ROOM);
    await db.insert(githubConnection).values({ installationId: 1, status: "connected" });
    const limits = { limit: 5_000, resetAt: new Date(Date.now() + 3_600_000) };
    const setUsed = (used: number) =>
      db
        .insert(rateLimitState)
        .values({ resource: "rest", ...limits, used })
        .onConflictDoUpdate({ target: rateLimitState.resource, set: { used } });
    const { run } = tick({
      ...{ database: db, jobs, ticks: { finished: () => {} } },
    } as unknown as WorkerContext);
    const { signal } = new AbortController();
    const runTick = () => run(null, { jobId: "", signal, write: writeWithLock });

    await setUsed(2_500);
    // A time that has passed, as after a sync that was tried an hour ago.
    await db.update(syncRunItems).set({ expectedAt: new Date(Date.now() - 3_600_000) });
    await runTick();
    expect(await jobRows(db, "app-sync")).toEqual([]);
    // No room at all until GitHub's hour ends.
    const item = await itemOf(runId, appId);
    expect(item).toMatchObject({ status: "deferred", deferredReason: "budget" });
    expect(Date.parse(item.expectedAt ?? "")).toBeGreaterThan(Date.now() + 3_500_000);

    await setUsed(0);
    await runTick();
    expect(await jobRows(db, "app-sync")).toMatchObject([{ data: { appId }, priority: 10 }]);
  });
});

describe("the active run", () => {
  test("a run with the trigger scheduled or webhook is never the active run", async () => {
    const [app, other] = (await addApps(2)) as [string, string];
    await begin(app, "scheduled");
    await begin(other, "webhook");

    const automatic = await allRuns();
    expect(automatic.map(({ trigger, status }) => [trigger, status])).toEqual([
      ["scheduled", "running"],
      ["webhook", "running"],
    ]);
    expect(await runs.readActive(db)).toBeNull();
    for (const { id } of automatic) expect(await runs.read(db, id)).toBeNull();

    const runId = await newRun("refresh_all", [app, other]);
    expect(await runs.readActive(db)).toEqual({
      ...{ id: runId, kind: "refresh_all", total: 2, finished: 0 },
    });
  });

  test("an import goes before a refresh, and it ends with its last item", async () => {
    const [app, other] = (await addApps(2)) as [string, string];
    const one = await newRun("refresh_app", [other]);
    const all = await newRun("refresh_all", [other]);
    const imported = await newRun("import", [app]);
    const active = async () => (await runs.readActive(db))?.id;

    expect(await active()).toBe(imported);
    await sync(app, FAILED);
    expect(await active()).toBe(all);
    await db.update(syncRuns).set({ status: "completed" }).where(eq(syncRuns.id, all));
    expect(await active()).toBe(one);
  });

  test("an automatic sync that was cut off is taken over by the next one", async () => {
    const [app] = (await addApps(1)) as [string];
    await begin(app, "scheduled");
    await begin(app, "webhook");
    // Their app comes at its next slot, not with the next tick.
    expect(await waiting()).toEqual([]);

    await sync(app, OK, "scheduled");
    await sync(app, OK, "webhook");

    expect((await allRuns()).map(({ trigger, status }) => [trigger, status])).toEqual([
      ["scheduled", "completed"],
      ["webhook", "completed"],
    ]);
  });

  test("an app that is gone or hidden gets no run", async () => {
    const [app] = (await addApps(1)) as [string];
    await hide(app);

    expect([await begin(app), await begin(NO_ID)]).toEqual([null, null]);
    expect(await allRuns()).toEqual([]);
  });
});

describe("an item that waits while a scheduled sync brings its app", () => {
  test("is done in every run of the owner that waits for the app", async () => {
    const [app, other] = (await addApps(2)) as [string, string];
    const imported = await newRun("import", [app, other]);
    const refresh = await newRun("refresh_app", [app]);
    await sync(app, NO_ROOM);

    await sync(app, OK, "scheduled");

    expect(await itemOf(imported, app)).toMatchObject({
      ...{ status: "succeeded", durationMs: 900, deferredReason: null, expectedAt: null },
    });
    expect(await read(imported)).toMatchObject({ status: "running", succeeded: 1, failed: 0 });
    expect(await itemOf(imported, other)).toMatchObject({ status: "waiting" });
    expect(await read(refresh)).toMatchObject({ status: "completed", succeeded: 1, total: 1 });
  });

  test("is done also if no job of the import has reached it yet", async () => {
    const [app] = (await addApps(1)) as [string];
    const runId = await newRun("import", [app]);

    await sync(app, OK, "scheduled");

    expect(await read(runId)).toMatchObject({ status: "completed", succeeded: 1 });
    expect(vi.mocked(recordUsageEvent).mock.calls.map(([, { event }]) => event)).toMatchObject([
      { name: "import_completed", fields: { repoCount: 1, failedCount: 0 } },
    ]);
  });

  test("goes on waiting if the sync began before the run: that data is older than the click", async () => {
    const [app] = (await addApps(1)) as [string];
    const running = present(await begin(app, "scheduled"));
    const runId = await newRun("refresh_all", [app]);
    // The clock was set back between the two, so the time of the run is the earlier one.
    const startedAt = sql`${syncRuns.startedAt} - interval '1 hour'`;
    await db.update(syncRuns).set({ startedAt }).where(eq(syncRuns.id, runId));

    await runs.endItems(db, running, OK, true);

    expect(await read(runId)).toMatchObject({ status: "queued", succeeded: 0 });
  });

  test("starts a run that nobody has started, because the rest of it still waits", async () => {
    const [app, other] = (await addApps(2)) as [string, string];
    const runId = await newRun("import", [app, other]);

    await sync(app, OK, "scheduled");

    expect(await read(runId)).toMatchObject({ status: "running", succeeded: 1, total: 2 });
  });

  test.each([
    ["webhook", "scheduled"],
    ["scheduled", "webhook"],
  ] as const)("in a run of the kind %s is left alone by a %s sync", async (trigger, automatic) => {
    const [app] = (await addApps(1)) as [string];
    const runId = present(await begin(app, trigger)).runs[0]?.id ?? "";
    await db.update(syncRunItems).set({ status: "waiting" });

    await sync(app, OK, automatic);

    const items = db.select().from(syncRunItems).where(eq(syncRunItems.runId, runId));
    expect(await items).toMatchObject([{ status: "waiting", durationMs: null }]);
  });

  test.each([
    ["fails", FAILED],
    ["finds no room", NO_ROOM],
    ["is interrupted", { kind: "interrupted" }],
  ] as const)("goes on waiting if the sync %s", async (_name, end) => {
    const [app] = (await addApps(1)) as [string];
    const runId = await newRun("import", [app]);

    await sync(app, end, "scheduled");

    expect(await read(runId)).toMatchObject({ status: "queued", succeeded: 0, failed: 0 });
  });

  test("goes on waiting if the sync has stored nothing", async () => {
    const [app] = (await addApps(1)) as [string];
    const runId = await newRun("import", [app]);

    await runs.endItems(db, present(await begin(app, "scheduled")), OK);

    expect(await read(runId)).toMatchObject({ status: "queued", succeeded: 0 });
  });

  test("is left to its own sync if that is running, and counts once", async () => {
    const [app] = (await addApps(1)) as [string];
    const runId = await newRun("import", [app]);
    const own = present(await begin(app));

    await sync(app, OK, "scheduled");
    expect(await itemOf(runId, app)).toMatchObject({ status: "running" });
    await runs.endItems(db, own, { ...OK, durationMs: 5 }, true);

    expect(await itemOf(runId, app)).toMatchObject({ status: "succeeded", durationMs: 5 });
    expect(await read(runId)).toMatchObject({ succeeded: 1, total: 1 });
  });

  test("changes nothing in a run that was stopped, nor in one whose app is hidden", async () => {
    const [app, hidden] = (await addApps(2)) as [string, string];
    const stopped = await newRun("import", [app]);
    await db.update(syncRuns).set({ status: "stopped" }).where(eq(syncRuns.id, stopped));
    const refresh = await newRun("refresh_all", [app, hidden]);
    const running = present(await begin(hidden, "scheduled"));
    await hide(hidden);

    await sync(app, OK, "scheduled");
    // Its sync is discarded, so it has stored nothing.
    await runs.endItems(db, running, { kind: "interrupted" });

    expect(await read(stopped)).toMatchObject({ status: "stopped", succeeded: 0 });
    // What is hidden is no work any more, so the run is over.
    expect(await read(refresh)).toMatchObject({ status: "completed", succeeded: 1, total: 1 });
  });
});

describe("the end of an import", () => {
  test("the end of an import run records import_completed once, through usage/record-event; a refresh records none", async () => {
    const [app, other] = (await addApps(2)) as [string, string];
    const runId = await newRun("import", [app, other]);
    await newRun("refresh_all", [app, other]);
    const [first, second] = [present(await begin(app)), present(await begin(other))];

    // Both ends wait for the row of the run, and then go on together.
    const ends = await database.owner.transaction(async (barrier) => {
      await barrier.select().from(syncRuns).where(eq(syncRuns.id, runId)).for("update");
      const holder = await backendOf(barrier);
      const one = track(runs.endItems(db, first, OK));
      const pid = await waitBehind(database.owner, holder, one, "wait for the run");
      const two = track(runs.endItems(db, second, FAILED));
      await vi.waitFor(async () => {
        const { rows } = await database.owner.execute(
          sql`select 1 from pg_locks where not granted and pid <> ${pid}`,
        );
        expect(rows.length).toBeGreaterThan(0);
      });
      return [one, two];
    });
    for (const end of ends) expect(await end.settled).toEqual({ status: "fulfilled", value: true });

    const { startedAt, finishedAt, ...run } = await read(runId);
    expect(run).toMatchObject({ status: "completed", succeeded: 1, failed: 1 });
    expect(recordUsageEvent).toHaveBeenCalledTimes(1);
    const stored = await events();
    expect(stored).toMatchObject([
      { event: "import_completed", appId: null, fields: { repo_count: 2, failed_count: 1 } },
    ]);
    const { duration_ms: durationMs } = present(stored[0]).fields as { duration_ms: number };
    const length = Date.parse(present(finishedAt)) - Date.parse(startedAt);
    expect(Math.abs(durationMs - length)).toBeLessThanOrEqual(1);
  });

  test("an end that is undone records nothing", async () => {
    const [app] = (await addApps(1)) as [string];
    await newRun("import", [app]);
    const items = present(await begin(app));
    await database.owner.execute(sql`
      alter table sync_runs add constraint no_end check (status <> 'completed') not valid`);

    await expect(runs.endItems(db, items, OK)).rejects.toThrow();

    expect(recordUsageEvent).not.toHaveBeenCalled();
  });
});

describe("a deletion at the same time", () => {
  test("an item that ends during a deletion writes nothing and does not deadlock", async () => {
    const [app] = (await addApps(1)) as [string];
    await newRun("import", [app]);
    const items = present(await begin(app));

    const { writer, tablesWithRows } = await deletionFirst(database, () =>
      runs.endItems(db, items, OK),
    );

    expect(writer).toEqual({ status: "fulfilled", value: false });
    expect(tablesWithRows).toEqual([]);
    expect(recordUsageEvent).not.toHaveBeenCalled();
  });

  test("an end that has the lock first leaves nothing", async () => {
    const [app] = (await addApps(1)) as [string];
    await newRun("import", [app]);
    const items = present(await begin(app));

    const { writer, tablesWithRows } = await writerFirst(database, syncRunItems, () =>
      runs.endItems(db, items, OK),
    );

    expect(writer).toEqual({ status: "fulfilled", value: true });
    expect(tablesWithRows).toEqual([]);
  });

  test("an end waits for the purge of its app, whose items go in any order", async () => {
    const [app] = (await addApps(1)) as [string];
    for (const kind of ["import", "refresh_app"] as const) await newRun(kind, [app]);
    const items = present(await begin(app));

    const end = await database.owner.transaction(async (purge) => {
      await purge.select().from(apps).where(eq(apps.id, app)).for("update");
      const ending = track(runs.endItems(db, items, OK));
      await waitBehind(database.owner, await backendOf(purge), ending, "wait for the purge");
      // It has no lock on an item yet.
      await purge.select().from(syncRunItems).for("update", { noWait: true });
      await purge.delete(apps);
      return ending;
    });

    expect(await end.settled).toEqual({ status: "fulfilled", value: true });
    expect((await allRuns()).map(({ status, total }) => [status, total])).toEqual([
      ["completed", 0],
      ["completed", 0],
    ]);
  });

  test("a sync that starts during a deletion gets no run", async () => {
    const [app] = (await addApps(1)) as [string];

    const { writer, tablesWithRows } = await deletionFirst(database, () => begin(app));

    expect(writer).toEqual({ status: "fulfilled", value: null });
    expect(tablesWithRows).toEqual([]);
  });
});
