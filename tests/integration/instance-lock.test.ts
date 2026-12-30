import { eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import * as sessionsRoute from "@/app/api/v1/sessions/route";
import { createSession } from "@/features/auth/infrastructure/sessions";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import {
  assertInstanceLock,
  deleteWithLock,
  InstanceLockTimeoutError,
  InstanceStateMissingError,
  readInstanceState,
  signInWithLock,
  writeWithLock,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import { errorCode } from "@/platform/db/migration-error";
import { apps, instanceState, sessions, workerState } from "@/platform/db/schema";
import {
  backendOf,
  deleteEverything,
  deletionFirst,
  tablesWithRows,
  track,
  waitBehind,
  writerFirst,
  type Tracked,
} from "../support/deletion-race";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { APP_URL, newClient, OWNER, stubWebSettings } from "./support/web";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));

const DEADLOCK = "40P01";
const STATEMENT_CANCELLED = "57014";
const GENERATION = 3;
const WAIT_LIMIT_MS = 5_000;

const postgres = setupPostgres();

/** An instance in use, so that both checks let a writer pass. */
async function activeInstance(): Promise<TestDatabase> {
  const database = await postgres.createDatabase();
  await database.owner.update(instanceState).set({ status: "active", dataGeneration: GENERATION });
  return database;
}

const addSession = (transaction: Pick<Database, "insert">) =>
  transaction.insert(sessions).values({
    tokenHash: randomBytes(32).toString("hex"),
    absoluteExpiresAt: sql`now() + interval '30 days'`,
  });
const beat = (transaction: Pick<Database, "insert">) =>
  transaction.insert(workerState).values({ startedAt: sql`now()`, seenAt: sql`now()` });
const addApp = (transaction: Pick<Database, "insert">, githubRepoId = 1) =>
  transaction.insert(apps).values({
    githubRepoId,
    ownerLogin: "example",
    name: `app-${githubRepoId}`,
    isPrivate: false,
    isArchived: false,
    syncSlot: 0,
  });

const heartbeat = (db: Database, generation = GENERATION) =>
  writeWithLock(db, { lock: "key share", generation }, async (transaction) => {
    await beat(transaction);
  });
/** As the sign-in of T-029: a session, and the status if the instance is empty. */
const signIn = (db: Database) =>
  signInWithLock(db, async (transaction, state) => {
    await addSession(transaction);
    await transaction.update(instanceState).set({ status: "onboarding" });
    return state;
  });

/** Opens at the latest when the test ends, because a transaction that waits on would block the clean-up. */
function gate() {
  const { promise, resolve } = Promise.withResolvers<void>();
  onTestFinished(() => resolve());
  return { opened: promise, open: () => resolve() };
}

/** Holds the lock until `release()`. */
async function hold(db: Database, take: (db: Database, write: Write) => Promise<unknown>) {
  const held = Promise.withResolvers<number>();
  const end = gate();
  const holding = take(db, async (transaction) => {
    held.resolve(await backendOf(transaction));
    await end.opened;
  });
  holding.catch(held.reject);
  return {
    pid: await held.promise,
    release: async () => {
      end.open();
      await holding;
    },
  };
}
type Write = (transaction: LockedTransaction) => Promise<void>;

const MODES = {
  "key share": (db: Database, write: Write) =>
    writeWithLock(db, { lock: "key share", generation: GENERATION }, write),
  "no key update": (db: Database, write: Write) =>
    writeWithLock(db, { lock: "no key update", generation: GENERATION }, write),
  update: (db: Database, write: Write) => deleteWithLock(db, write),
};
type Mode = keyof typeof MODES;

/** The connections that wait for this one, also if it still waits itself and is only ahead of them. */
async function queueBehind(observer: Database, pid: number): Promise<number[]> {
  const { rows } = await observer.execute<{ pid: number }>(sql`
    select distinct pid from pg_locks where not granted and ${pid}::integer = any(pg_blocking_pids(pid))`);
  return rows.map((row) => row.pid);
}

/** Waits until nobody holds or wants a lock on `instance_state`. A lost connection lets go a moment later. */
const expectNoLockLeft = (observer: Database) =>
  expect
    .poll(async () => {
      const { rows } = await observer.execute(sql`
        select pid, mode from pg_locks where relation = 'instance_state'::regclass
          and database = (select oid from pg_database where datname = current_database())`);
      return rows;
    })
    .toEqual([]);

/**
 * Three writers take turns, so that at least one always holds the lock: a new one comes, and only when it
 * has the lock or waits does the oldest end. This goes on until the deletion has ended, in either way.
 * Gives that end, and the number of sessions that each writer saw, in the order in which they came.
 */
async function deleteDuringWrites<T>({ app, owner }: TestDatabase, deletion: () => Promise<T>) {
  const sessionsSeen: (number | undefined)[] = [];
  const come = () => {
    const index = sessionsSeen.push(undefined) - 1;
    const end = gate();
    const pid = Promise.withResolvers<number>();
    const work = track(
      MODES["key share"](app, async (transaction) => {
        sessionsSeen[index] = await transaction.$count(sessions);
        pid.resolve(await backendOf(transaction));
        await end.opened;
      }),
    );
    return { work, end, pid: pid.promise, hasLock: () => sessionsSeen[index] !== undefined };
  };

  const writers = [come(), come()];
  const ahead = await Promise.all(writers.map(({ pid }) => pid));
  const deleting = track(deletion());
  const deletionPid = await waitBehind(owner, ahead, deleting, "wait for the writers");
  for (let oldest = 0; !deleting.hasEnded(); oldest += 1) {
    const queue = new Set(await queueBehind(owner, deletionPid));
    const next = come();
    writers.push(next);
    await vi.waitUntil(
      async () =>
        next.hasLock() || (await queueBehind(owner, deletionPid)).some((pid) => !queue.has(pid)),
      { timeout: 30_000, interval: 5 },
    );
    writers[oldest]?.end.open();
  }
  for (const { end } of writers) end.open();
  for (const { work } of writers) await valueOf(work);
  return { deletion: await deleting.settled, sessionsSeen };
}

async function valueOf<T>(work: Tracked<T>): Promise<T> {
  const end = await work.settled;
  if (end.status === "rejected") throw end.reason;
  return end.value;
}

describe("a writer and a deletion", () => {
  test("an insert waits for a deletion", async () => {
    const database = await activeInstance();
    const { writer, tablesWithRows: left } = await deletionFirst(database, () =>
      heartbeat(database.app),
    );
    expect(writer).toEqual({
      status: "fulfilled",
      value: { outcome: "refused", reason: "unconfigured" },
    });
    expect(left).toEqual([]);
    expect(await readInstanceState(database.app)).toEqual({
      status: "unconfigured",
      dataGeneration: GENERATION + 1,
    });
  });

  test("a deletion waits for an insert and removes it", async () => {
    const database = await activeInstance();
    const { writer, tablesWithRows: left } = await writerFirst(database, workerState, () =>
      heartbeat(database.app),
    );
    expect(writer).toEqual({
      status: "fulfilled",
      value: { outcome: "written", value: undefined },
    });
    expect(left).toEqual([]);
  });

  test("a sign-in that waits for the deletion belongs to the new instance, one before it is deleted", async () => {
    const waiting = await activeInstance();
    const after = await deletionFirst(waiting, () => signIn(waiting.app));
    expect(after.writer).toEqual({
      status: "fulfilled",
      value: { status: "unconfigured", dataGeneration: GENERATION + 1 },
    });
    expect(after.tablesWithRows).toEqual(["sessions"]);

    const first = await activeInstance();
    const before = await writerFirst(first, sessions, () => signIn(first.app));
    expect(before.writer.status).toBe("fulfilled");
    expect(before.tablesWithRows).toEqual([]);
    expect((await readInstanceState(first.app)).status).toBe("unconfigured");
  });

  test("a waiting writer sees the deletion also if the database asks for a stricter isolation", async () => {
    const database = await activeInstance();
    const level = "default_transaction_isolation = 'repeatable read'";
    await postgres.asSuperuser(`ALTER DATABASE ${database.name} SET ${level}`);
    const { writer } = await deletionFirst(database, () => heartbeat(database.app));
    expect(writer).toMatchObject({ value: { outcome: "refused" } });
  });

  test("the race finds a writer that takes no lock, in both orders", async () => {
    const database = await activeInstance();
    await expect(deletionFirst(database, async () => beat(database.app))).rejects.toThrow(
      "did not wait for the deletion",
    );
    await expect(
      writerFirst(database, sessions, async () => addSession(database.app)),
    ).rejects.toThrow("did not wait for the writer");
  });

  test("a writer goes on when the deletion before it is rolled back", async () => {
    const { app, owner } = await activeInstance();
    await addSession(owner);
    let writer: ReturnType<typeof track<Awaited<ReturnType<typeof heartbeat>>>> | undefined;
    const deletion = deleteWithLock(app, async (transaction) => {
      writer = track(heartbeat(app));
      await waitBehind(owner, await backendOf(transaction), writer, "wait for the deletion");
      await deleteEverything(transaction);
      throw new Error("halfway");
    });
    await expect(deletion).rejects.toThrow("halfway");
    await expectNoLockLeft(owner);
    expect(await writer?.settled).toMatchObject({ value: { outcome: "written" } });
    expect(await tablesWithRows(owner)).toEqual(["sessions", "worker_state"]);
    expect((await readInstanceState(app)).dataGeneration).toBe(GENERATION);
  });
});

describe("a deletion that waits", () => {
  /** The two writers before the deletion saw the session, and nobody else did. */
  const expectOnlyThoseBefore = (sessionsSeen: readonly (number | undefined)[]) => {
    expect(sessionsSeen.slice(0, 2)).toEqual([1, 1]);
    expect(sessionsSeen.length).toBeGreaterThan(2);
    expect(new Set(sessionsSeen.slice(2))).toEqual(new Set([0]));
  };

  test("three writers without a gap: the deletion gets the lock after those before it", async () => {
    const database = await activeInstance();
    await addSession(database.owner);

    const { deletion, sessionsSeen } = await deleteDuringWrites(database, () =>
      deleteWithLock(database.app, async (transaction) => {
        await transaction.delete(sessions);
      }),
    );

    expect(deletion).toEqual({ status: "fulfilled", value: undefined });
    expectOnlyThoseBefore(sessionsSeen);
    await expectNoLockLeft(database.owner);
  });

  test("three writers without a gap: DELETE /api/v1/sessions ends every session", async () => {
    const database = await activeInstance();
    stubWebSettings();
    getWebDatabase.mockReturnValue(database.app);
    const token = await signInWithLock(database.app, (tx) => createSession(tx, OWNER));
    const request = new Request(new URL("/api/v1/sessions", APP_URL), {
      method: "DELETE",
      headers: {
        ...newClient(),
        "Sec-Fetch-Site": "same-origin",
        Cookie: `__Host-devboard_session=${token}`,
      },
    });

    const { deletion, sessionsSeen } = await deleteDuringWrites(database, async () => {
      const answer = await sessionsRoute.DELETE(request, { params: Promise.resolve({}) });
      return answer.status;
    });

    expect(deletion).toEqual({ status: "fulfilled", value: 204 });
    expectOnlyThoseBefore(sessionsSeen);
    expect(await database.owner.$count(sessions)).toBe(0);
  });

  test("a writer that comes while a deletion waits sees the new generation and writes nothing", async () => {
    const { app, owner } = await activeInstance();
    const ahead = await hold(app, MODES["key share"]);
    const deletion = track(
      deleteWithLock(app, async (transaction) => {
        await deleteEverything(transaction);
        // In use again at once, so that only the generation can stop the writer.
        await transaction.update(instanceState).set({ status: "active" });
      }),
    );
    const deletionPid = await waitBehind(owner, ahead.pid, deletion, "wait for the writer");
    const writer = track(heartbeat(app));
    await waitBehind(owner, deletionPid, writer, "wait for the deletion");
    expect(deletion.hasEnded()).toBe(false);
    // Plain reads go on, so pages still open.
    expect((await readInstanceState(app)).dataGeneration).toBe(GENERATION);

    await ahead.release();

    await valueOf(deletion);
    expect(await valueOf(writer)).toEqual({ outcome: "refused", reason: "old_generation" });
    expect(await tablesWithRows(owner)).toEqual([]);
    expect((await readInstanceState(app)).dataGeneration).toBe(GENERATION + 1);
  });

  test.each(["key share", "no key update"] as const)(
    "a writer that is ahead and changes the row does not wait for the deletion (%s)",
    async (mode) => {
      const { app, owner } = await activeInstance();
      const goOn = gate();
      const held = Promise.withResolvers<number>();
      const ahead = track(
        MODES[mode](app, async (transaction) => {
          held.resolve(await backendOf(transaction));
          await goOn.opened;
          await transaction.update(instanceState).set({ includeForks: true });
        }),
      );
      const aheadPid = await held.promise;
      const deletion = track(deleteWithLock(app, deleteEverything));
      await waitBehind(owner, aheadPid, deletion, "wait for the writer");

      goOn.open();

      expect(await valueOf(ahead)).toMatchObject({ outcome: "written" });
      await valueOf(deletion);
      expect((await readInstanceState(app)).dataGeneration).toBe(GENERATION + 1);
    },
  );

  test("a deletion that gives up changes nothing, and the writers go on at once", async () => {
    const { app, owner } = await activeInstance();
    await addSession(owner);
    const ahead = await hold(app, MODES["key share"]);
    const deletion = track(deleteWithLock(app, deleteEverything));
    const deletionPid = await waitBehind(owner, ahead.pid, deletion, "wait for the writer");
    const writer = track(heartbeat(app));
    await waitBehind(owner, deletionPid, writer, "wait for the deletion");

    // Ends the statement with the same code as its limit of 5 seconds, but at a known moment.
    await app.execute(sql`select pg_cancel_backend(${deletionPid}::integer)`);

    expect(await deletion.settled).toMatchObject({
      reason: expect.any(InstanceLockTimeoutError) as unknown,
    });
    // The writer that was ahead still has its lock, so only the deletion was in the way.
    expect(await valueOf(writer)).toMatchObject({ outcome: "written" });
    expect(await tablesWithRows(owner)).toEqual(["sessions", "worker_state"]);
    expect((await readInstanceState(app)).dataGeneration).toBe(GENERATION);
    await ahead.release();
    await expectNoLockLeft(owner);
  });

  test("two deletions between writers of every kind do not deadlock", async () => {
    const { app, owner } = await activeInstance();
    const ahead = await hold(app, MODES["no key update"]);
    const first = track(deleteWithLock(app, deleteEverything));
    const firstPid = await waitBehind(owner, ahead.pid, first, "wait for the writer");
    const second = track(deleteWithLock(app, deleteEverything));
    const secondPid = await waitBehind(owner, firstPid, second, "wait for the first deletion");
    const writers = [heartbeat(app), signIn(app), MODES["no key update"](app, async () => {})];
    const waiting = writers.map((writer) => track<unknown>(writer));
    await expect.poll(async () => (await queueBehind(owner, secondPid)).length).toBe(3);

    await ahead.release();

    for (const work of [first, second, ...waiting]) await valueOf<unknown>(work);
    expect((await readInstanceState(app)).dataGeneration).toBe(GENERATION + 2);
    await expectNoLockLeft(owner);
  });

  test("deletions and writers that all start at once do not deadlock", async () => {
    const { app, owner } = await activeInstance();
    await addApp(owner);
    // As the writers of plan.md section 4.2: the lock, the app row, then other rows.
    const changeApp = async (transaction: LockedTransaction) => {
      await transaction.update(apps).set({ isArchived: true });
      await addSession(transaction);
    };
    const kinds = [
      () => signIn(app),
      () => MODES["key share"](app, changeApp),
      () => deleteWithLock(app, deleteEverything),
      () => MODES["no key update"](app, changeApp),
      () => MODES["key share"](app, async (transaction) => void (await addSession(transaction))),
    ];
    const ends = await Promise.allSettled(
      Array.from({ length: 8 }, () => kinds).flatMap((round) => round.map((start) => start())),
    );
    expect(ends.filter(({ status }) => status === "rejected")).toEqual([]);
    expect((await readInstanceState(app)).dataGeneration).toBe(GENERATION + 8);
    await expectNoLockLeft(owner);
  });
});

describe("the check after the lock", () => {
  test("a writer with an old generation is refused", async () => {
    const { app, owner } = await activeInstance();
    for (const lock of ["key share", "no key update"] as const) {
      const given = { lock, generation: GENERATION - 1 };
      const result = await writeWithLock(app, given, async (transaction) => {
        await beat(transaction);
      });
      expect(result).toEqual({ outcome: "refused", reason: "old_generation" });
    }
    expect(await tablesWithRows(owner)).toEqual([]);
  });

  test("in share mode only a sign-in may skip the check", async () => {
    const { app, owner } = await postgres.createDatabase();
    const { dataGeneration } = await readInstanceState(app);
    for (const lock of ["key share", "no key update"] as const) {
      const result = await writeWithLock(app, { lock, generation: dataGeneration }, async (tx) => {
        await beat(tx);
      });
      expect(result).toEqual({ outcome: "refused", reason: "unconfigured" });
    }
    expect(await tablesWithRows(owner)).toEqual([]);

    await signIn(app);
    expect(await tablesWithRows(owner)).toEqual(["sessions"]);
    expect((await readInstanceState(app)).status).toBe("onboarding");
    expect(await heartbeat(app, dataGeneration)).toMatchObject({ outcome: "written" });
  });

  test("a writer gets the result of its work back", async () => {
    const { app } = await activeInstance();
    const given = { lock: "key share", generation: GENERATION } as const;
    const result = await writeWithLock(app, given, (_transaction, state) => Promise.resolve(state));
    expect(result).toEqual({
      outcome: "written",
      value: { status: "active", dataGeneration: GENERATION },
    });
  });
});

describe("the lock", () => {
  // PostgreSQL 18, table 13.3. FOR SHARE is not used.
  test.each<[Mode, Mode, "waits" | "runs"]>([
    ["key share", "key share", "runs"],
    ["key share", "no key update", "runs"],
    ["key share", "update", "waits"],
    ["no key update", "key share", "runs"],
    ["no key update", "no key update", "waits"],
    ["no key update", "update", "waits"],
    ["update", "key share", "waits"],
    ["update", "no key update", "waits"],
    ["update", "update", "waits"],
  ])(
    "three modes: share, no key update, update (%s, then %s: %s)",
    async (held, wanted, expected) => {
      const { app, owner } = await activeInstance();
      const holder = await hold(app, MODES[held]);
      const second = track<unknown>(MODES[wanted](app, async () => {}));
      if (expected === "waits") {
        await waitBehind(owner, holder.pid, second, "wait");
        expect(second.hasEnded()).toBe(false);
      } else {
        expect((await second.settled).status).toBe("fulfilled");
      }
      await holder.release();
      expect((await second.settled).status).toBe("fulfilled");
    },
  );

  test("two sign-ins and a deletion that waits for both do not deadlock", async () => {
    const { app, owner } = await activeInstance();
    const [one, other] = [gate(), gate()];
    const pids: number[] = [];
    const signInAfter = (start: Promise<void>) =>
      track(
        signInWithLock(app, async (transaction) => {
          pids.push(await backendOf(transaction));
          await start;
          await addSession(transaction);
          await transaction.update(instanceState).set({ status: "onboarding" });
        }),
      );
    const writers = [signInAfter(one.opened), signInAfter(other.opened)];
    await expect.poll(() => pids.length).toBe(2);
    const deletion = track(deleteWithLock(app, deleteEverything));
    await waitBehind(owner, pids, deletion, "wait for the sign-ins");
    one.open();
    other.open();
    for (const work of [...writers, deletion])
      expect((await work.settled).status).toBe("fulfilled");
    expect(await tablesWithRows(owner)).toEqual([]);
  });

  test("the order lock, then app row ends well, and the other order deadlocks", async () => {
    const { app, owner } = await activeInstance();
    await addApp(owner);
    const lockApp = (transaction: Pick<Database, "select">) =>
      transaction.select({ id: apps.id }).from(apps).where(eq(apps.githubRepoId, 1)).for("update");

    const inOrder = await Promise.allSettled(
      Array.from({ length: 6 }, (_, index) =>
        index % 2
          ? deleteWithLock(app, async (transaction) => void (await lockApp(transaction)))
          : MODES["key share"](app, async (transaction) => void (await lockApp(transaction))),
      ),
    );
    expect(inOrder.map(({ status }) => status)).toEqual(Array(6).fill("fulfilled"));

    // The wrong order: the app row first, then the row of instance_state.
    const wrong = Promise.withResolvers<number>();
    const goOn = gate();
    const wrongOrder = track(
      app.transaction(async (transaction) => {
        await lockApp(transaction);
        wrong.resolve(await backendOf(transaction));
        await goOn.opened;
        await transaction.select().from(instanceState).for("key share");
      }),
    );
    const pid = await wrong.promise;
    const deletion = track(deleteWithLock(app, async (tx) => void (await lockApp(tx))));
    await waitBehind(owner, pid, deletion, "wait for the app row");
    goOn.open();
    const ends = await Promise.all([wrongOrder.settled, deletion.settled]);
    const codes = ends.map((end) => (end.status === "rejected" ? errorCode(end.reason) : "none"));
    expect(codes.toSorted()).toEqual([DEADLOCK, "none"]);
  });

  test("a transaction without the lock is no locked one, for the types and at run time", async () => {
    const { app } = await activeInstance();
    const needsLock = (transaction: LockedTransaction) => assertInstanceLock(transaction);

    // @ts-expect-error The pool itself: every statement would be its own transaction.
    expect(() => needsLock(app)).toThrow("holds no instance lock");
    await app.transaction((transaction) => {
      // @ts-expect-error A transaction that was opened without the module.
      expect(() => needsLock(transaction)).toThrow("holds no instance lock");
      return Promise.resolve();
    });

    let kept: LockedTransaction | undefined;
    await signInWithLock(app, (transaction) => {
      needsLock(transaction);
      kept = transaction;
      return Promise.resolve();
    });
    expect(() => needsLock(kept as LockedTransaction)).toThrow("holds no instance lock");
  });
});

describe("a failure", () => {
  test("in web a wait of more than 5 seconds fails and writes nothing", async () => {
    const { app, owner } = await activeInstance();
    const holder = await hold(app, MODES.update);
    const startedAt = performance.now();
    const [checked, signedIn] = await Promise.allSettled([heartbeat(app), signIn(app)]);
    const waited = performance.now() - startedAt;
    await holder.release();

    for (const end of [checked, signedIn]) {
      expect(end).toMatchObject({ reason: expect.any(InstanceLockTimeoutError) as unknown });
    }
    expect(waited).toBeGreaterThanOrEqual(WAIT_LIMIT_MS - 100);
    expect(await tablesWithRows(owner)).toEqual([]);
    expect(await heartbeat(app)).toMatchObject({ outcome: "written" });
  });

  test("a deletion that waits more than 5 seconds in web fails, and leaves no lock", async () => {
    const { app, owner } = await activeInstance();
    await addSession(owner);
    const holder = await hold(app, MODES["key share"]);
    await expect(deleteWithLock(app, deleteEverything)).rejects.toThrow(InstanceLockTimeoutError);
    expect(await heartbeat(app)).toMatchObject({ outcome: "written" });
    await holder.release();
    await expectNoLockLeft(owner);
    expect(await tablesWithRows(owner)).toEqual(["sessions", "worker_state"]);
  });

  test("a slow statement after the lock is not taken for a lock that was not free", async () => {
    const { app, owner } = await activeInstance();
    const slow = MODES["key share"](app, async (transaction) => {
      await beat(transaction);
      await transaction.execute(sql`set local statement_timeout = 50`);
      await transaction.execute(sql`select pg_sleep(60)`);
    });
    const error: unknown = await slow.catch((reason: unknown) => reason);
    expect(error).not.toBeInstanceOf(InstanceLockTimeoutError);
    expect(errorCode(error)).toBe(STATEMENT_CANCELLED);
    expect(await tablesWithRows(owner)).toEqual([]);
  });

  test("without the row of instance_state nothing is written", async () => {
    const { app, owner } = await activeInstance();
    await owner.delete(instanceState);
    await expect(readInstanceState(app)).rejects.toThrow(InstanceStateMissingError);
    await expect(heartbeat(app)).rejects.toThrow(InstanceStateMissingError);
    await expect(signIn(app)).rejects.toThrow(InstanceStateMissingError);
    await expect(deleteWithLock(app, deleteEverything)).rejects.toThrow(InstanceStateMissingError);
    expect(await tablesWithRows(owner)).toEqual([]);
  });

  test("a writer that fails or loses its connection while it waits writes nothing", async () => {
    const { app, owner } = await activeInstance();
    const failing = signInWithLock(app, async (transaction) => {
      await addSession(transaction);
      throw new Error("after the insert");
    });
    await expect(failing).rejects.toThrow("after the insert");

    const holder = await hold(app, MODES.update);
    const writer = track(heartbeat(app));
    const pid = await waitBehind(owner, holder.pid, writer, "wait for the lock");
    await app.execute(sql`select pg_terminate_backend(${pid}::integer)`);
    const end = await writer.settled;
    await holder.release();
    expect(end.status).toBe("rejected");
    expect(end).not.toMatchObject({ reason: expect.any(InstanceLockTimeoutError) as unknown });
    expect(await tablesWithRows(owner)).toEqual([]);
    expect(await heartbeat(app)).toMatchObject({ outcome: "written" });
  });

  test("the first error is reported, not the one of the ROLLBACK after it", async () => {
    const { app } = await activeInstance();
    const lost = MODES["key share"](app, async (transaction) => {
      await transaction.execute(sql`select pg_terminate_backend(pg_backend_pid())`);
    });
    expect(errorCode(await lost.catch((reason: unknown) => reason))).toBe("57P01");
  });

  test("a connection that is lost before the COMMIT is not reported as written", async () => {
    const { app, owner } = await activeInstance();
    const lost = MODES["key share"](app, async (transaction) => {
      await beat(transaction);
      const pid = await backendOf(transaction);
      // With a time, PostgreSQL answers when the connection is gone.
      await app.execute(sql`select pg_terminate_backend(${pid}::integer, 10000)`);
    });
    await expect(lost).rejects.toThrow();
    expect(await tablesWithRows(owner)).toEqual([]);
  });
});

describe("the limits of a deletion with a deadline", () => {
  test("it ends when its time is over, also while it waits for the lock", async () => {
    const { app, owner } = await activeInstance();
    await addSession(owner);
    const holder = await hold(app, MODES["key share"]);
    const startedAt = performance.now();
    const waiting = deleteWithLock(app, deleteEverything, { timeLeftMs: 300 });
    await expect(waiting).rejects.toThrow(InstanceLockTimeoutError);
    expect(performance.now() - startedAt).toBeLessThan(WAIT_LIMIT_MS);
    // It lets go of the table too: another writer passes while the first one still holds the row.
    expect(await heartbeat(app)).toMatchObject({ outcome: "written" });
    await holder.release();

    const slow = deleteWithLock(
      app,
      async (transaction) => {
        await deleteEverything(transaction);
        await transaction.execute(sql`select pg_sleep(60)`);
      },
      { timeLeftMs: 300 },
    );
    await expect(slow).rejects.toThrow();
    expect(performance.now() - startedAt).toBeLessThan(WAIT_LIMIT_MS);
    await expectNoLockLeft(owner);
    expect(await tablesWithRows(owner)).toEqual(["sessions", "worker_state"]);
    expect((await readInstanceState(app)).dataGeneration).toBe(GENERATION);
  });

  test("it lifts the limits of the pool for itself only", async () => {
    const { app } = await activeInstance();
    const limitsOf = async (db: Pick<Database, "execute">) => {
      const { rows } = await db.execute(sql`
        select current_setting('statement_timeout') as statement,
          current_setting('transaction_timeout') as transaction`);
      return rows;
    };
    const during = await deleteWithLock(app, limitsOf, { timeLeftMs: 30_000 });
    expect(during).toEqual([{ statement: "0", transaction: "30s" }]);
    expect(await deleteWithLock(app, limitsOf)).toEqual([{ statement: "5s", transaction: "10s" }]);
    expect(await limitsOf(app)).toEqual([{ statement: "5s", transaction: "10s" }]);
  });

  test.each([0, -1, 0.5, 30_001, Number.NaN])(
    "a time of %s ms is refused, because PostgreSQL reads 0 as no limit",
    async (timeLeftMs) => {
      const { app, owner } = await activeInstance();
      await addSession(owner);
      await expect(deleteWithLock(app, deleteEverything, { timeLeftMs })).rejects.toThrow(
        RangeError,
      );
      expect(await tablesWithRows(owner)).toEqual(["sessions"]);
    },
  );
});
