import { asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import * as snapshotPort from "@/features/trends/application/ports/snapshot";
import { writeWithLock } from "@/platform/db/instance-lock";
import { apps, metricSnapshots } from "@/platform/db/schema";
import { JOBS, type JobContext } from "@/platform/jobs";
import {
  backendOf,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import { dailySnapshot, isSnapshotDue } from "@/worker/handlers/daily-snapshot";
import { ago, DAY, SCHEDULED, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { activeInstance, LOCK, UNTIL } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { insertApp } from "./support/schema";
import { runInProcess } from "./support/worker";

/* The job `daily-snapshot` with a real database: one row for each visible app and UTC day (R-026). */

vi.mock("@/features/trends/application/ports/snapshot", { spy: true });

const TAKEOVER_MS = 15_000;
const NUMBERS = { stars: 5, forks: 4, openIssues: 3, contributors: 2 };
const postgres = setupPostgres();
let world: SyncWorld;

beforeEach(async () => {
  world = await startSyncWorld(postgres, 3);
  await world.owner.update(apps).set(NUMBERS);
  vi.clearAllMocks();
});

const plainWrite: JobContext["write"] = (db, lock, write) => writeWithLock(db, lock, write);
const snapshot = (write = plainWrite, signal = new AbortController().signal) =>
  dailySnapshot(world.context).run(null, { jobId: "", signal, write });

const rows = () =>
  world.owner
    .select()
    .from(metricSnapshots)
    .orderBy(asc(metricSnapshots.day), asc(metricSnapshots.appId));
const utcDay = async (daysAgo = 0) => {
  const { rows: found } = await world.owner.execute<{ day: string }>(
    sql`select ((now() at time zone 'utc')::date - ${daysAgo}::integer)::text as day`,
  );
  return found[0]?.day ?? "";
};
const appIds = () => [0, 1, 2].map((index) => world.appIdOf(index)).sort();

test("the handler daily-snapshot writes through trends/snapshot", async () => {
  await snapshot();
  const day = await utcDay();
  expect(await rows()).toEqual(appIds().map((appId) => ({ appId, day, ...NUMBERS })));
  const { calls } = vi.mocked(snapshotPort.writeSnapshot).mock;
  expect(calls.map(([, input]) => input)).toEqual(appIds().map((appId) => ({ appId, day })));
});

test("one row per UTC day", async () => {
  await snapshot();
  const first = await rows();
  await world.owner.update(apps).set({ stars: 99 });
  await snapshot();
  expect(await rows()).toEqual(first);
});

// 12 hours behind UTC and 14 ahead: at any time, one of them has another day.
test.each(["Etc/GMT+12", "Pacific/Kiritimati"])(
  "the day is the one of UTC in %s too",
  async (zone) => {
    await snapshot((db, lock, write) =>
      writeWithLock(db, lock, async (transaction, state) => {
        await transaction.execute(sql`select set_config('timezone', ${zone}, true)`);
        return write(transaction, state);
      }),
    );
    expect(new Set((await rows()).map(({ day }) => day))).toEqual(new Set([await utcDay()]));
  },
);

test("a day without a worker stays a gap", async () => {
  const appId = world.appIdOf();
  await world.owner.insert(metricSnapshots).values({ appId, day: await utcDay(3), stars: 1 });
  expect(await isSnapshotDue(world.app)).toBe(true);
  await snapshot();
  const days = (await rows()).filter((row) => row.appId === appId).map(({ day }) => day);
  expect(days).toEqual([await utcDay(3), await utcDay()]);
});

test("a missed 00:10 is written later the same day", async () => {
  const database = await activeInstance(postgres);
  const id = await insertApp(database, { lastSyncedAt: new Date(), ...NUMBERS });
  const worker = runInProcess({ databaseUrl: database.appUrl });
  await worker.reached(TAKEOVER_MS);
  worker.advance(TAKEOVER_MS);
  await worker.said("the worker works");
  await vi.waitFor(async () => {
    const found = await database.owner.select().from(metricSnapshots);
    expect(found).toEqual([{ appId: id, day: await utcDay(), ...NUMBERS }]);
  }, UNTIL);
  expect(await isSnapshotDue(database.app)).toBe(false);
});

describe("which apps", () => {
  test("a hidden app and one that never synced get no row, and make none due", async () => {
    await world.setApp({ visibility: "hidden", hiddenAt: new Date() }, 0);
    await world.setApp({ stars: null }, 1);
    await snapshot();
    expect((await rows()).map(({ appId }) => appId)).toEqual([world.appIdOf(2)]);
    expect(await isSnapshotDue(world.app)).toBe(false);
  });

  test("the row of an import is the one of that day", async () => {
    await world.owner.update(apps).set({ stars: null });
    await world.run(SCHEDULED);
    const [imported] = await rows();
    await snapshot();
    expect(await rows()).toEqual([imported]);
  });

  test("an app that is hidden or purged after the list gets no row", async () => {
    const [hidden, purged, left] = appIds() as [string, string, string];
    let writes = 0;
    await snapshot(async (db, lock, write) => {
      writes += 1;
      if (writes === 1) {
        await world.owner
          .update(apps)
          .set({ visibility: "hidden", hiddenAt: new Date() })
          .where(eq(apps.id, hidden));
        await world.owner.delete(apps).where(eq(apps.id, purged));
      }
      return writeWithLock(db, lock, write);
    });
    expect(writes).toBe(3);
    expect((await rows()).map(({ appId }) => appId)).toEqual([left]);
  });
});

describe("together with other work", () => {
  test("a snapshot waits for the owner who hides the app at this moment", async () => {
    const [first, ...others] = appIds() as [string, string, string];
    const running = await world.owner.transaction(async (hiding) => {
      await hiding
        .update(apps)
        .set({ visibility: "hidden", hiddenAt: new Date() })
        .where(eq(apps.id, first));
      const started = track(snapshot());
      await waitBehind(world.owner, await backendOf(hiding), started, "wait for the owner");
      return { started };
    });
    await running.started.settled;
    expect((await rows()).map(({ appId }) => appId)).toEqual(others);
  });

  test("two jobs at the same time write one row for each app", async () => {
    await Promise.all([snapshot(), snapshot(), snapshot()]);
    expect((await rows()).map(({ appId }) => appId)).toEqual(appIds());
  });

  test("a snapshot that waits for a deletion is not written", async () => {
    const { writer, tablesWithRows } = await deletionFirst(world, () => snapshot());
    expect(tablesWithRows).toEqual([]);
    expect(writer.status).toBe("fulfilled");
    // Nothing of the new start is touched either: the job asked for the old data.
    expect(snapshotPort.writeSnapshot).not.toHaveBeenCalled();
  });

  test("a deletion that waits for a snapshot deletes it", async () => {
    const { tablesWithRows } = await writerFirst(world, metricSnapshots, () => snapshot());
    expect(tablesWithRows).toEqual([]);
  });

  test("an instance that is not set up has nothing to write", async () => {
    await world.setInstance({ status: "unconfigured" });
    await snapshot();
    expect(await rows()).toEqual([]);
  });
});

describe("a failure", () => {
  test("of one app does not stop the others, and the next try writes the missing row", async () => {
    vi.mocked(snapshotPort.writeSnapshot).mockRejectedValueOnce(new Error("no answer"));
    await expect(snapshot()).rejects.toMatchObject({ message: "internal_error" });
    const [failed, ...others] = appIds();
    expect((await rows()).map(({ appId }) => appId)).toEqual(others);
    expect(world.logged.join("\n")).toContain(failed);
    await snapshot();
    expect((await rows()).map(({ appId }) => appId)).toEqual(appIds());
  });

  test("a worker that stops writes no other row", async () => {
    const stop = new AbortController();
    const reason = new Error("stop");
    vi.mocked(snapshotPort.writeSnapshot).mockImplementationOnce(() => {
      stop.abort(reason);
      return Promise.reject(new Error("closed"));
    });
    await expect(snapshot(plainWrite, stop.signal)).rejects.toBe(reason);
    expect(await rows()).toEqual([]);
    // Nothing is wrong with the app.
    expect(world.logged).toEqual([]);
  });

  test("daily-snapshot has a retry limit of its own", async () => {
    const { rows: queues } = await world.owner.execute<{ name: string; retry_limit: number }>(
      sql`select name, retry_limit from pgboss.queue where retry_limit > 0 and name not like '\\_\\_%'`,
    );
    expect(queues).toEqual([{ name: "daily-snapshot", retry_limit: 3 }]);
    expect(JOBS.dailySnapshot.retryLimit).toBe(3);
  });

  test("the next try waits a minute, so that a restart of the database does not use up all", async () => {
    vi.mocked(snapshotPort.writeSnapshot).mockRejectedValueOnce(new Error("no connection"));
    await world.jobs.work(dailySnapshot(world.context));
    await writeWithLock(world.app, LOCK, (tx) => world.jobs.send(tx, JOBS.dailySnapshot, null));
    const waiting = await vi.waitUntil(async () => {
      const { rows: found } = await world.owner.execute<{ seconds: number }>(sql`
        select extract(epoch from start_after - now())::double precision as seconds
        from pgboss.job where name = 'daily-snapshot' and state = 'retry'`);
      return found[0];
    }, UNTIL);
    expect(waiting.seconds).toBeGreaterThan(45);
    expect(waiting.seconds).toBeLessThanOrEqual(60);
  });

  test("an old snapshot is no reason to write", async () => {
    await snapshot();
    expect(await isSnapshotDue(world.app)).toBe(false);
    await world.owner.update(metricSnapshots).set({ day: ago(DAY).toISOString().slice(0, 10) });
    expect(await isSnapshotDue(world.app)).toBe(true);
  });
});
