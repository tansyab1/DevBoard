import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { changeSyncInterval } from "@/features/sync/application";
import { createResultWriter, type FinishedSync } from "@/features/sync/application/record-result";
import { syncPeriodMs } from "@/features/sync/domain/slots";
import {
  lockApp,
  readSyncStart,
  storeSync,
  type SyncResult,
  type SyncStart,
} from "@/features/sync/infrastructure/store";
import type { Database } from "@/platform/db";
import { InstanceLockTimeoutError, writeWithLock } from "@/platform/db/instance-lock";
import { apps, instanceState } from "@/platform/db/schema";
import {
  backendOf,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
  type Tracked,
} from "@/tests/support/deletion-race";
import { activeInstance, LOCK } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { insertApp, present } from "./support/schema";

const MINUTE = 60_000;
/** Of the clock, for a slow computer. */
const TOLERANCE_MS = 20_000;
const INTERVAL = 15;

const STORED = { outcome: "stored" };
const NEWER = { outcome: "discarded", reason: "newer_sync" };
const SUCCESS: FinishedSync = { kind: "succeeded", isFullPass: false };
const FAILURE = { kind: "failed", isAppFailure: true, code: "github_error" } as const;

const postgres = setupPostgres();
const { recordResult, writeResult } = createResultWriter(lockApp);
type AppRow = typeof apps.$inferSelect;

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
/** The `sync_slot` of an app whose slot comes in so many minutes. */
const slotIn = (minutes: number, intervalMinutes = INTERVAL) => {
  const period = syncPeriodMs(intervalMinutes);
  return (inMinutes(minutes).getTime() % period) / period;
};
const startOf = async (db: Database, appId: string) => present(await readSyncStart(db, appId));
const laterThan = (start: SyncStart, ms = 1) => ({
  ...start,
  startedAt: new Date(+start.startedAt + ms),
});

/** An app that has every value a result can change, with its slot in 10 of 12 minutes. */
async function oneApp(values: Partial<AppRow> = {}) {
  const database = await activeInstance(postgres);
  const { app, owner } = database;
  await owner.update(instanceState).set({ syncIntervalMinutes: INTERVAL });
  const appId = await insertApp(database, {
    lastSyncedAt: inMinutes(-30),
    lastAttemptAt: inMinutes(-20),
    lastFullSyncAt: inMinutes(-300),
    nextSyncAt: inMinutes(-1),
    lastErrorCode: "timeout",
    consecutiveFailures: 1,
    syncSlot: slotIn(10),
    ...values,
  });
  const row = async () => present((await owner.select().from(apps).where(eq(apps.id, appId)))[0]);
  return {
    ...{ database, app, owner, appId, row },
    start: await startOf(app, appId),
    /** Minutes until the app is due. */
    wait: async () => ((await row()).nextSyncAt.getTime() - Date.now()) / MINUTE,
  };
}

const expectMinutes = (actual: number, minutes: number) =>
  expect(Math.abs(actual - minutes) * MINUTE).toBeLessThan(TOLERANCE_MS);

describe("a counted failure", () => {
  test("a counted failure stores the failure count, the code, last_attempt_at and next_sync_at, and leaves last_synced_at alone", async () => {
    const { database, app, start, row, wait } = await oneApp();
    const other = await insertApp(database, { nextSyncAt: inMinutes(-1) });
    const others = () => app.select().from(apps).where(eq(apps.id, other));
    const [before, othersBefore] = [await row(), await others()];
    expect(await recordResult(app, start, FAILURE)).toEqual(STORED);
    expect(await others()).toEqual(othersBefore);
    const after = await row();
    expect(after).toEqual({
      ...before,
      consecutiveFailures: 2,
      lastErrorCode: "github_error",
      lastAttemptAt: start.startedAt,
      nextSyncAt: after.nextSyncAt,
    });
    expectMinutes(await wait(), 2);
  });

  test("failures 1 to 6 give 1, 2, 4 and 8 minutes, then the slot", async () => {
    const { app, appId, row, wait } = await oneApp({ consecutiveFailures: 0 });
    for (const [index, minutes] of [1, 2, 4, 8, 10, 10].entries()) {
      await recordResult(app, await startOf(app, appId), FAILURE);
      expect((await row()).consecutiveFailures).toBe(index + 1);
      expectMinutes(await wait(), minutes);
    }
  });

  test("the next attempt is never later than the slot", async () => {
    const { app, start, wait } = await oneApp({ consecutiveFailures: 3, syncSlot: slotIn(5) });
    await recordResult(app, start, FAILURE);
    expectMinutes(await wait(), 5);
  });

  test("the time counts from the end of the sync, and the slot is at most one period after its start", async () => {
    const { app, start, row, wait } = await oneApp();
    const long = { ...start, startedAt: inMinutes(-4) };
    await recordResult(app, long, FAILURE);
    expectMinutes(await wait(), 2);
    expect((await row()).lastAttemptAt).toEqual(long.startedAt);
    await recordResult(app, laterThan(long), SUCCESS);
    expectMinutes(await wait(), 8);
  });
});

describe("two syncs of one app that overlap", () => {
  test.each([
    [0, 1, 1],
    [1, 2, 2],
  ])("both fail, and after %i failures that counts as one", async (before, count, minutes) => {
    const { app, start, row, wait } = await oneApp({ consecutiveFailures: before });
    const later = laterThan(start);
    await recordResult(app, start, FAILURE);
    expect(await recordResult(app, later, { ...FAILURE, code: "timeout" })).toEqual(STORED);
    expect(await row()).toMatchObject({
      ...{ consecutiveFailures: count, lastErrorCode: "timeout", lastAttemptAt: later.startedAt },
    });
    expectMinutes(await wait(), minutes);
  });

  test("a failure after a success counts", async () => {
    const { app, start, row, wait } = await oneApp({ consecutiveFailures: 2 });
    await recordResult(app, start, SUCCESS);
    await recordResult(app, laterThan(start), FAILURE);
    expect((await row()).consecutiveFailures).toBe(1);
    expectMinutes(await wait(), 1);
  });

  test.each(["no_token", "no_room"] as const)(
    "one that ends with %s after a failure takes none away",
    async (kind) => {
      const { app, start, row } = await oneApp();
      await recordResult(app, start, FAILURE);
      await recordResult(app, laterThan(start), { kind });
      expect((await row()).consecutiveFailures).toBe(2);
    },
  );

  test("a lasting error still reaches 3 failures", async () => {
    const { app, appId, row } = await oneApp({ consecutiveFailures: 0 });
    for (const count of [1, 2, 3]) {
      const start = await startOf(app, appId);
      await recordResult(app, start, FAILURE);
      await recordResult(app, laterThan(start), FAILURE);
      expect((await row()).consecutiveFailures).toBe(count);
    }
  });
});

describe("a success", () => {
  test("a success sets the count to 0, clears the error code and stores last_attempt_at and next_sync_at", async () => {
    const { app, start, row, wait } = await oneApp({ consecutiveFailures: 5 });
    const before = await row();
    expect(await recordResult(app, start, SUCCESS)).toEqual(STORED);
    const after = await row();
    expect(after).toEqual({
      ...before,
      consecutiveFailures: 0,
      lastErrorCode: null,
      lastAttemptAt: start.startedAt,
      nextSyncAt: after.nextSyncAt,
    });
    expectMinutes(await wait(), 10);
  });

  test("a full pass stores its start time in last_full_sync_at, another sync does not change it", async () => {
    const { app, appId, start, row } = await oneApp();
    await recordResult(app, start, { kind: "succeeded", isFullPass: true });
    expect((await row()).lastFullSyncAt).toEqual(start.startedAt);
    const next = laterThan(await startOf(app, appId));
    expect(await recordResult(app, next, SUCCESS)).toEqual(STORED);
    expect(await row()).toMatchObject({
      lastFullSyncAt: start.startedAt,
      lastAttemptAt: next.startedAt,
    });
  });

  test("it can be written in the transaction that stores the data, and ends with it", async () => {
    const { app, start, row } = await oneApp();
    const before = await row();
    const failing = storeSync(app, start, NOTHING_NEW, async (transaction) => {
      expect(await writeResult(transaction, start, SUCCESS)).toEqual(STORED);
      throw new Error("The rest failed");
    });
    await expect(failing).rejects.toThrow("The rest failed");
    expect(await row()).toEqual(before);

    await storeSync(app, start, NOTHING_NEW, async (transaction) => {
      await writeResult(transaction, start, SUCCESS);
    });
    const { startedAt } = start;
    expect(await row()).toMatchObject({
      ...{ lastSyncedAt: startedAt, lastAttemptAt: startedAt, consecutiveFailures: 0 },
    });
  });
});

const NOTHING_NEW: SyncResult = {
  repository: { isChanged: false },
  issues: { probe: { isChanged: false }, changedSince: null, items: [] },
  releases: { isChanged: false },
};

describe("no attempt", () => {
  test.each<[string, FinishedSync]>([
    ["a pause", { kind: "paused" }],
    ["a failure that is not of the app", { ...FAILURE, isAppFailure: false }],
  ])("a sync that a pause ends changes no column of apps (%s)", async (_case, sync) => {
    const { app, start, row } = await oneApp();
    const before = await row();
    expect(await recordResult(app, start, sync)).toEqual({ outcome: "unchanged" });
    expect(await row()).toEqual(before);
  });

  test("a sync without room in the shared budget is due at its slot and counts as no failure", async () => {
    const { app, start, row, wait } = await oneApp();
    const before = await row();
    expect(await recordResult(app, start, { kind: "no_room" })).toEqual(STORED);
    const after = await row();
    expect(after).toEqual({ ...before, nextSyncAt: after.nextSyncAt });
    expectMinutes(await wait(), 10);
  });

  test("a sync without room does not change last_attempt_at", async () => {
    const { app, start, row } = await oneApp({ lastAttemptAt: null });
    await recordResult(app, start, { kind: "no_room" });
    expect((await row()).lastAttemptAt).toBeNull();
  });

  test("a sync that got a token with wrong permissions stores only the code connection_error: the failure count and last_synced_at stay, and the app is due at its next slot", async () => {
    const { app, start, row, wait } = await oneApp();
    const before = await row();
    expect(await recordResult(app, start, { kind: "no_token" })).toEqual(STORED);
    const after = await row();
    expect(after).toEqual({
      ...before,
      lastErrorCode: "connection_error",
      nextSyncAt: after.nextSyncAt,
    });
    expectMinutes(await wait(), 10);
  });
});

describe("two syncs of one app", () => {
  test.each<[string, FinishedSync]>([
    ["a success", SUCCESS],
    ["a failure", { ...FAILURE, code: "invalid_response" }],
  ])(
    "a late failure does not overwrite the result of a sync that started later (%s)",
    async (_case, newer) => {
      const { app, start, row } = await oneApp();
      await recordResult(app, laterThan(start), newer);
      const before = await row();
      for (const late of [FAILURE, SUCCESS, { kind: "no_room" }, { kind: "no_token" }] as const) {
        expect(await recordResult(app, start, late)).toEqual(NEWER);
      }
      expect(await row()).toEqual(before);
    },
  );

  test("a result that is written twice counts once", async () => {
    const { app, start, row } = await oneApp();
    expect(await recordResult(app, start, FAILURE)).toEqual(STORED);
    expect(await recordResult(app, start, FAILURE)).toEqual(NEWER);
    expect((await row()).consecutiveFailures).toBe(2);
  });

  test("of two results at the same time the one of the later start stays", async () => {
    const { app, owner, start: older, row } = await oneApp();
    let waiting: Tracked<unknown> | undefined;
    await writeWithLock(app, LOCK, async (transaction) => {
      await writeResult(transaction, laterThan(older), SUCCESS);
      waiting = track(recordResult(app, older, FAILURE));
      await waitBehind(owner, await backendOf(transaction), waiting, "wait for the newer result");
    });
    expect(await present(waiting).settled).toMatchObject({ value: NEWER });
    expect(await row()).toMatchObject({ consecutiveFailures: 0, lastErrorCode: null });
  });

  test.each([
    ["before", true],
    ["after", false],
  ])(
    "an older failure between the data of a newer sync and its result changes nothing in the end (%s it)",
    async (_case, isOlderFirst) => {
      const { app, start: older, row, wait } = await oneApp();
      const newer = laterThan(older);
      expect(await storeSync(app, newer, NOTHING_NEW)).toEqual(STORED);
      const results = [
        () => recordResult(app, older, FAILURE),
        () => recordResult(app, newer, SUCCESS),
      ];
      for (const write of isOlderFirst ? results : results.toReversed()) await write();
      expect(await row()).toMatchObject({
        ...{ lastSyncedAt: newer.startedAt, lastAttemptAt: newer.startedAt },
        ...{ consecutiveFailures: 0, lastErrorCode: null },
      });
      expectMinutes(await wait(), 10);
    },
  );

  test("after the clock was set back, results are stored again, and an older one is still refused", async () => {
    const {
      app,
      start: older,
      row,
      wait,
    } = await oneApp({
      lastAttemptAt: new Date("2100-01-01T00:00:00.000Z"),
      nextSyncAt: new Date("2100-01-01T00:00:00.000Z"),
    });
    const newer = laterThan(older);
    expect(await recordResult(app, newer, FAILURE)).toEqual(STORED);
    expect(await row()).toMatchObject({ consecutiveFailures: 2, lastAttemptAt: newer.startedAt });
    expectMinutes(await wait(), 2);
    expect(await recordResult(app, older, SUCCESS)).toEqual(NEWER);
  });
});

test("the result of an app that was hidden, purged or deleted meanwhile is dropped", async () => {
  const { app, owner, start, row } = await oneApp();
  const discarded = (reason: string) => ({ outcome: "discarded", reason });
  await owner.update(apps).set({ syncGeneration: 1 });
  const before = await row();
  expect(await recordResult(app, start, FAILURE)).toEqual(discarded("app_hidden"));
  expect(await row()).toEqual(before);
  await owner.delete(apps);
  expect(await recordResult(app, start, FAILURE)).toEqual(discarded("app_gone"));
  const unlocked = createResultWriter(() => Promise.resolve(null));
  await expect(unlocked.recordResult(app, start, FAILURE)).rejects.toThrow("The app is gone");
  await owner.update(instanceState).set({ dataGeneration: start.dataGeneration + 1 });
  expect(await recordResult(app, start, FAILURE)).toEqual(discarded("old_generation"));
});

test("an interval that changes while the result waits for the app counts", async () => {
  const { app, owner, start, wait } = await oneApp();
  let waiting: Tracked<unknown> | undefined;
  await writeWithLock(app, { ...LOCK, lock: "no key update" }, async (transaction) => {
    await transaction.update(instanceState).set({ syncIntervalMinutes: 5 });
    await changeSyncInterval(transaction, { minutes: 5 });
    waiting = track(recordResult(app, start, SUCCESS));
    await waitBehind(owner, await backendOf(transaction), waiting, "wait for the change");
  });
  expect(await present(waiting).settled).toMatchObject({ value: STORED });
  // One period of the new interval. The slot of the old one is in 10 minutes.
  expect(await wait()).toBeLessThanOrEqual(4);
});

describe('"Delete all data"', () => {
  test("a result that is written during a deletion does not deadlock", async () => {
    const first = await oneApp();
    const late = await deletionFirst(first.database, () =>
      recordResult(first.app, first.start, FAILURE),
    );
    expect(late).toMatchObject({
      writer: { value: { outcome: "discarded", reason: "unconfigured" } },
      tablesWithRows: [],
    });
    const second = await oneApp();
    const early = await writerFirst(second.database, apps, () =>
      recordResult(second.app, second.start, FAILURE),
    );
    expect(early).toMatchObject({ writer: { value: STORED }, tablesWithRows: [] });
  });

  test("a write that waits longer than 5 seconds for a deletion fails without a change and counts no failure", async () => {
    const { app, owner, start, row } = await oneApp();
    const before = await row();
    await owner.transaction(async (deletion) => {
      await deletion.select().from(instanceState).for("update");
      await expect(recordResult(app, start, FAILURE)).rejects.toThrow(InstanceLockTimeoutError);
    });
    expect(await row()).toEqual(before);
    expect(await recordResult(app, start, FAILURE)).toEqual(STORED);
  });
});
