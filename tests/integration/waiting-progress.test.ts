import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { startSyncRun } from "@/features/sync/application/ports/start-run";
import { deferItems, readWaitingItems } from "@/features/sync/application/waiting-items";
import { writeWithLock } from "@/platform/db/instance-lock";
import { rateLimitState, syncRunItems } from "@/platform/db/schema";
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
 * What the owner reads while the items of an import wait for the budget (R-005, "The budget is used up"): the
 * reason, a time that is still to come, and the number of apps that are there.
 */

const postgres = setupPostgres();
let world: SyncWorld;
beforeEach(async () => {
  world = await startSyncWorld(postgres, 2);
  await world.setApp({ nextSyncAt: ago(-5 * MINUTE) }, 1);
});

const startImport = (...appIds: string[]) =>
  writeWithLock(world.app, LOCK, (transaction) =>
    startSyncRun(transaction, { kind: "import", appIds }),
  );
async function runTick(): Promise<void> {
  const { run } = tick({ ...world.context, ticks: { ...world.context.ticks, finished: vi.fn() } });
  const { signal } = new AbortController();
  await run(null, { jobId: "", signal, write: writeWithLock });
}
const setLimits = (values: Partial<typeof rateLimitState.$inferInsert>) =>
  world.owner
    .update(rateLimitState)
    .set({ limit: 5_000, resetAt: ago(-HOUR), refilledAt: ago(0), used: 0, ...values });
/** No import has room until the hour ends, but a scheduled sync has. */
const NO_ROOM = { used: 2_350, scheduledTokens: 60 };
const untilExpected = async () =>
  (await world.runItems()).map(({ expectedAt }) => (expectedAt?.getTime() ?? 0) - Date.now());

test("the scheduled sync of an app ends its item, and the last one ends the import", async () => {
  await startImport(world.appIdOf());
  await queue(world.jobs, world.app, world.appIdOf(), "import");
  await setLimits(NO_ROOM);
  await world.run(SHARED, { priority: "import" });
  expect(await world.runItems()).toMatchObject([{ status: "deferred", run: "running" }]);
  await world.setApp({ nextSyncAt: ago(MINUTE) });

  await runTick();
  await world.run(SCHEDULED);

  expect(await world.runItems()).toMatchObject([
    { trigger: "scheduled", status: "succeeded" },
    { trigger: "import", status: "succeeded", run: "completed", expectedAt: null },
  ]);
});

test("a scheduled sync that fails leaves the item waiting", async () => {
  await startImport(world.appIdOf());
  await setLimits(NO_ROOM);
  await runTick();
  world.control.addFault({
    match: { kind: "repository" },
    effect: { type: "answer", status: 500 },
  });

  await world.run(SCHEDULED);

  expect(await world.runItems()).toMatchObject([
    { trigger: "scheduled", status: "failed" },
    { trigger: "import", status: "deferred", run: "queued" },
  ]);
});

test("Refresh all during a scheduled sync goes on waiting, because the sync may have read older data", async () => {
  const appIds = [world.appIdOf()];
  const gateway = world.interruptedAt("GET /repos/{owner}/{repo}", () =>
    writeWithLock(world.app, LOCK, (transaction) =>
      startSyncRun(transaction, { kind: "refresh_all", appIds }),
    ),
  );

  await world.run(SCHEDULED, { gateway });

  expect((await world.row()).lastSyncedAt).not.toBeNull();
  expect(await world.runItems()).toMatchObject([
    { trigger: "scheduled", status: "succeeded" },
    { trigger: "manual", status: "waiting", run: "queued" },
  ]);
});

// The tick takes an item back whose job is lost. If the job was only slow, its sync still ends the item.
test("a sync whose item has gone back to the queue meanwhile counts it all the same", async () => {
  await startImport(world.appIdOf());
  const gateway = world.interruptedAt("GET /repos/{owner}/{repo}", () =>
    world.owner
      .update(syncRunItems)
      .set({ status: "deferred", deferredReason: "budget", expectedAt: ago(-HOUR) }),
  );

  await world.run(SHARED, { priority: "import", gateway });

  expect((await world.row()).lastSyncedAt).not.toBeNull();
  expect(await world.runItems()).toMatchObject([
    { trigger: "import", status: "succeeded", run: "completed", expectedAt: null },
  ]);
});

test("a sync that stored nothing leaves such an item to the queue", async () => {
  await startImport(world.appIdOf());
  const gateway = world.interruptedAt("GET /repos/{owner}/{repo}", async () => {
    await world.owner
      .update(syncRunItems)
      .set({ status: "deferred", deferredReason: "budget", expectedAt: ago(-HOUR) });
    world.control.addFault({ match: { kind: "graphql" }, effect: { type: "answer", status: 500 } });
  });

  await world.run(SHARED, { priority: "import", gateway });

  expect(await world.row()).toMatchObject({ lastSyncedAt: null, consecutiveFailures: 1 });
  expect(await world.runItems()).toMatchObject([
    { trigger: "import", status: "deferred", run: "running", deferredReason: "budget" },
  ]);
});

describe("a tick without room", () => {
  test("leaves an item alone whose sync has started since the tick looked", async () => {
    await startImport(world.appIdOf());
    const [begun, open] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const gateway = world.watched({
      asked: () => {
        begun.resolve();
        return open.promise;
      },
    });
    let sync: Promise<void> | undefined;
    await writeWithLock(world.app, LOCK, async (transaction) => {
      const items = await readWaitingItems(transaction);
      expect(items).toHaveLength(1);
      sync = world.run(SHARED, { priority: "webhook", gateway });
      await begun.promise;
      await deferItems(transaction, items, ago(-HOUR));
    });
    expect(await world.runItems()).toMatchObject([{ status: "running", expectedAt: null }]);

    open.resolve();
    await sync;
    expect(await world.runItems()).toMatchObject([{ status: "succeeded", run: "completed" }]);
  });

  test("gives every waiting item the reason and the time, also one that was never tried", async () => {
    await startImport(world.appIdOf(), world.appIdOf(1));
    await setLimits({ used: 2_500 });

    await runTick();

    expect(await world.runItems()).toMatchObject([
      { status: "deferred", deferredReason: "budget" },
      { status: "deferred", deferredReason: "budget" },
    ]);
    // There is no room before the hour of GitHub ends.
    for (const left of await untilExpected()) expect(left).toBeGreaterThan(55 * MINUTE);
  });

  test("replaces a time that has passed", async () => {
    await startImport(world.appIdOf());
    await world.owner
      .update(syncRunItems)
      .set({ status: "deferred", deferredReason: "budget", expectedAt: ago(9 * MINUTE) });
    await setLimits({ used: 2_500 });

    await runTick();

    expect((await untilExpected())[0]).toBeGreaterThan(55 * MINUTE);
  });

  test("promises nothing before the next tick, which alone can start the item", async () => {
    await startImport(world.appIdOf());
    // The reserve of the scheduled syncs shrinks by 30 requests a minute, so there is room in 40 seconds.
    await setLimits({ used: 656, scheduledTokens: 60 });

    await runTick();

    const [left] = await untilExpected();
    expect(left).toBeGreaterThan(MINUTE - 10_000);
    expect(left).toBeLessThan(2 * MINUTE);
  });

  test("tells it of an item that a killed worker left behind", async () => {
    await startImport(world.appIdOf());
    await world.owner.update(syncRunItems).set({ status: "running" });
    await setLimits({ used: 2_500 });

    await runTick();

    expect(await world.runItems()).toMatchObject([{ status: "deferred" }]);
  });

  test("waits for nobody who has locked an item", async () => {
    await startImport(world.appIdOf(), world.appIdOf(1));
    await setLimits({ used: 2_500 });

    await world.owner.transaction(async (holder) => {
      const isFirst = eq(syncRunItems.appId, world.appIdOf());
      await holder.select().from(syncRunItems).where(isFirst).for("update");
      await holder.execute(sql`set local idle_in_transaction_session_timeout = '20s'`);
      await runTick();
    });

    const statuses = (await world.runItems()).map(({ status }) => status);
    expect(statuses.toSorted()).toEqual(["deferred", "waiting"]);
  });
});
