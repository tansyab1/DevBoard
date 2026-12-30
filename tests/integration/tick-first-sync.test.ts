import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { startSyncRun } from "@/features/sync/application/ports/start-run";
import { writeWithLock } from "@/platform/db/instance-lock";
import { rateLimitState, syncRuns } from "@/platform/db/schema";
import { tick } from "@/worker/handlers/tick";
import {
  ago,
  HOUR,
  MINUTE,
  SCHEDULED,
  SHARED,
  startSyncWorld,
  type SyncWorld,
} from "./support/app-sync";
import { LOCK, queue } from "./support/jobs";
import { setupPostgres } from "./support/postgres";

/*
 * An app whose first sync waits or runs is not synced by schedule too: both would read everything (R-005). And
 * whatever becomes of that sync, one of the two ways must be left.
 */

const postgres = setupPostgres();
let world: SyncWorld;
beforeEach(async () => {
  world = await startSyncWorld(postgres, 2);
  // Only the first one is due.
  await world.setApp({ nextSyncAt: ago(-5 * MINUTE), lastSyncedAt: ago(MINUTE) }, 1);
});

/** As the import does it: an item of its run, and a job. The slot of the app is there already. */
async function startImport(): Promise<void> {
  await writeWithLock(world.app, LOCK, (transaction) =>
    startSyncRun(transaction, { kind: "import", appIds: [world.appIdOf()] }),
  );
  await queue(world.jobs, world.app, world.appIdOf(), "import");
}
async function runTick(): Promise<void> {
  const { run } = tick({ ...world.context, ticks: { ...world.context.ticks, finished: vi.fn() } });
  const { signal } = new AbortController();
  await run(null, { jobId: "", signal, write: writeWithLock });
}
/** The apps with a job that waits or runs. */
const open = async (name: string) =>
  (await world.queued(name))
    .filter(({ state }) => ["created", "active"].includes(state))
    .map(({ data }) => (data as { appId: string }).appId);
const both = async () => ({ scheduled: await open(SCHEDULED), shared: await open(SHARED) });
const setLimits = (values: Partial<typeof rateLimitState.$inferInsert>) =>
  world.owner
    .update(rateLimitState)
    .set({ limit: 5_000, resetAt: ago(-HOUR), refilledAt: ago(0), used: 0, ...values });

describe("while its first sync is there, the tick does not queue the app again", () => {
  test("the job waits", async () => {
    await startImport();
    await runTick();
    expect(await both()).toEqual({ scheduled: [], shared: [world.appIdOf()] });
  });

  test("the job runs", async () => {
    await startImport();
    await world.startJob(SHARED, { priority: "import" });
    await runTick();
    expect(await both()).toEqual({ scheduled: [], shared: [world.appIdOf()] });
  });

  test("it takes no room from the apps that are due", async () => {
    await startImport();
    await world.setApp({ nextSyncAt: ago(MINUTE) }, 1);
    // For one sync of 4 requests.
    await setLimits({ scheduledTokens: 4 });
    await runTick();
    expect((await both()).scheduled).toEqual([world.appIdOf(1)]);
  });

  test("the whole import reads the app once", async () => {
    await startImport();
    await runTick();
    await world.run(SHARED, { priority: "import" });
    await runTick();
    expect(await both()).toEqual({ scheduled: [], shared: [] });
    expect(world.requests().filter((name) => name === "repository")).toHaveLength(1);
    expect(await world.runItems()).toMatchObject([{ trigger: "import", status: "succeeded" }]);
  });
});

test("an app that was synced before keeps its scheduled sync beside a job of the owner", async () => {
  await world.setApp({ lastSyncedAt: ago(12 * MINUTE) });
  await queue(world.jobs, world.app, world.appIdOf(), "manual");
  await runTick();
  expect(await open(SCHEDULED)).toEqual([world.appIdOf()]);
});

describe("one way is always left", () => {
  /** The sync that the tick has queued stores the app. */
  async function expectSynced(name: typeof SCHEDULED | typeof SHARED): Promise<void> {
    await world.run(name, name === SHARED ? { priority: "import" } : {});
    expect((await world.row()).lastSyncedAt).not.toBeNull();
  }

  test("the sync of the import has failed: the app is tried again when it is due", async () => {
    await startImport();
    world.fail({ kind: "release_list" }, 403);
    await world.run(SHARED, { priority: "import" });
    expect(await world.runItems()).toMatchObject([{ status: "failed" }]);
    expect(await both()).toEqual({ scheduled: [], shared: [] });

    world.control.clearFaults();
    await world.setApp({ nextSyncAt: ago(MINUTE) });
    await runTick();
    expect(await both()).toEqual({ scheduled: [], shared: [world.appIdOf()] });
    await expectSynced(SHARED);
  });

  test("the job itself has failed, and its run is over: the schedule syncs the app", async () => {
    await startImport();
    await world.owner.execute(sql`update pgboss.job set state = 'failed' where name = ${SHARED}`);
    await world.owner.update(syncRuns).set({ status: "completed", finishedAt: ago(0) });
    await runTick();
    expect(await both()).toEqual({ scheduled: [world.appIdOf()], shared: [] });
    await expectSynced(SCHEDULED);
  });

  test("the worker was killed: the next one closes the job, and the tick starts the item again, once", async () => {
    await startImport();
    await world.startJob(SHARED, { priority: "import" });
    expect(await world.jobs.closeLeftJobs()).toBe(1);
    await runTick();
    expect(await both()).toEqual({ scheduled: [], shared: [world.appIdOf()] });
    await expectSynced(SHARED);
    expect(await world.runItems()).toMatchObject([{ trigger: "import", status: "succeeded" }]);
  });

  test("the run was stopped while the job waits: the job syncs the app all the same", async () => {
    await startImport();
    await world.owner.update(syncRuns).set({ status: "stopped", finishedAt: ago(0) });
    await runTick();
    expect(await both()).toEqual({ scheduled: [], shared: [world.appIdOf()] });
    await expectSynced(SHARED);
  });

  test("the run was stopped and has no job any more: the schedule syncs the app", async () => {
    await startImport();
    await world.owner.execute(sql`delete from pgboss.job where name = ${SHARED}`);
    await world.owner.update(syncRuns).set({ status: "stopped", finishedAt: ago(0) });
    await runTick();
    expect(await both()).toEqual({ scheduled: [world.appIdOf()], shared: [] });
    await expectSynced(SCHEDULED);
  });

  describe("the item waits for the budget", () => {
    beforeEach(async () => {
      await startImport();
      await setLimits({ used: 2_500 });
      await world.run(SHARED, { priority: "import" });
      expect(await world.runItems()).toMatchObject([
        { status: "deferred", deferredReason: "budget" },
      ]);
      await world.setApp({ nextSyncAt: ago(MINUTE) });
    });

    test("without room for it, the schedule syncs the app", async () => {
      await setLimits({ used: 2_350, scheduledTokens: 60 });
      await runTick();
      expect(await both()).toEqual({ scheduled: [world.appIdOf()], shared: [] });
      await expectSynced(SCHEDULED);
    });

    test("with room, only the item is started", async () => {
      await setLimits({ scheduledTokens: 60 });
      await runTick();
      expect(await both()).toEqual({ scheduled: [], shared: [world.appIdOf()] });
      await expectSynced(SHARED);
    });
  });
});
