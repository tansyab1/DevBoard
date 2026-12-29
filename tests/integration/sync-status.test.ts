import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET as listApps } from "@/app/api/v1/apps/route";
import { readSyncStatus } from "@/app/api/v1/sync-status/read-status";
import { GET } from "@/app/api/v1/sync-status/route";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import type { Database } from "@/platform/db";
import type * as DatabaseModule from "@/platform/db";
import { signInWithLock } from "@/platform/db/instance-lock";
import * as schema from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { createFactories, type AppRow } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { expectContractResponse } from "@/tests/helpers/contract";
import { setupPostgres } from "./support/postgres";
import { APP_URL, newClient, OWNER, OWNER_ID, stubWebSettings } from "./support/web";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));

type Schemas = components["schemas"];
interface Answer {
  readonly data: Schemas["SyncStatus"];
  readonly meta: { serverTime: string; nextCursor: string | null; total: number };
}
type RunValues = Partial<typeof schema.syncRuns.$inferInsert>;
type ItemValues = Partial<typeof schema.syncRunItems.$inferInsert>;

const PATH = "/api/v1/sync-status";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const postgres = setupPostgres();
let db: Database;
let cookie: string;
let now: Date;
let make: ReturnType<typeof createFactories>;

/** The rules use the clock of the database, so every time of a test counts from it. */
const ago = (duration: number) => new Date(now.getTime() - duration);
const ahead = (duration: number) => ago(-duration);

beforeEach(async () => {
  stubWebSettings();
  db = (await postgres.createDatabase()).app;
  getWebDatabase.mockReturnValue(db);
  const [clock] = await db
    .select({ now: sql`now()`.mapWith(schema.apps.lastSyncedAt) })
    .from(schema.instanceState);
  now = clock?.now ?? new Date(Number.NaN);
  make = createFactories({ now });
  await signInOwner(db, make.ownerProfile({ githubUserId: OWNER_ID }));
  const token = await signInWithLock(db, (tx) => createSession(tx, OWNER));
  cookie = sessionCookie(token, APP_URL).split(";")[0] ?? "";
});

const headersOf = (session: string | null) => ({
  ...newClient(),
  ...(session !== null && { Cookie: session }),
});
const request = (query = "", session: string | null = cookie) =>
  GET(new Request(new URL(PATH + query, APP_URL), { headers: headersOf(session) }), {
    params: Promise.resolve({}),
  });
async function open(query = ""): Promise<Answer> {
  const answer = await request(query);
  const body = (await answer.clone().json()) as Answer;
  await expectContractResponse(answer, { method: "GET", path: PATH, status: 200 });
  return body;
}

const store = (...apps: AppRow[]) => writeRows(db, (tx) => insertRows(tx, schema.apps, apps));
const synced = (name: string, age: number, values: Parameters<typeof make.app>[0] = {}) =>
  make.app({ name, lastSyncedAt: ago(age), ...values });
const never = (name: string, values: Parameters<typeof make.app>[0] = {}) =>
  make.app({ name, lastSyncedAt: null, ...values });
const storeRun = async (
  values: RunValues,
  items: readonly (readonly [AppRow, ItemValues])[] = [],
) => {
  const run = make.syncRun({
    ...{ status: "running", total: items.length, succeeded: 0, finishedAt: null },
    startedAt: ago(MINUTE),
    ...values,
  });
  const rows = items.map(([app, item]) =>
    make.syncRunItem(run, app, { durationMs: null, ...item }),
  );
  await writeRows(db, async (tx) => {
    await insertRows(tx, schema.syncRuns, [run]);
    await insertRows(tx, schema.syncRunItems, rows);
  });
  return run;
};
const storePauses = (...pauses: (typeof schema.syncPauses.$inferInsert)[]) =>
  writeRows(db, (tx) => insertRows(tx, schema.syncPauses, pauses));
const storeLimit = (values: Partial<typeof schema.rateLimitState.$inferInsert>) => {
  const row = {
    ...({ resource: "rest", limit: 5_000, used: 100 } as const),
    ...{ resetAt: ahead(HOUR), refilledAt: now },
    ...values,
  };
  return writeRows(db, (tx) => insertRows(tx, schema.rateLimitState, [row]));
};

const appOf = ({ data }: Answer, name: string) => data.apps.find((app) => app.name === name);
const statesOf = (apps: readonly { name: string; freshness: Schemas["Freshness"] }[]) =>
  Object.fromEntries(apps.map(({ name, freshness }) => [name, freshness.state]));
const NOT_DEFERRED = { deferredReason: null, expectedAt: null };

const partial = (from: number, to: number | null) =>
  ({
    kind: "outage_partial",
    startedAt: ago(from),
    endedAt: to === null ? null : ago(to),
  }) as const;

describe("the global age", () => {
  test("the oldest visible app decides", async () => {
    await store(
      synced("new", MINUTE),
      synced("old", 42 * MINUTE),
      synced("hidden", 5 * HOUR, { visibility: "hidden" }),
    );

    expect((await open()).data.global).toEqual({
      ...{ state: "stale", errorCode: null },
      lastSyncedAt: ago(42 * MINUTE).toISOString(),
    });
  });

  test("an app that was never synced is older than every other one", async () => {
    await store(synced("old", 5 * HOUR), never("new"));

    expect((await open()).data.global).toEqual({
      ...{ state: "never", lastSyncedAt: null, errorCode: null },
    });
  });

  test("of the apps that were never synced, the one in the sync error state counts", async () => {
    await store(
      never("a"),
      never("b", { consecutiveFailures: 3, lastErrorCode: "timeout" }),
      never("c"),
    );

    expect((await open()).data.global).toMatchObject({ state: "error", errorCode: "timeout" });
  });

  describe("tells of a sync only if the owner waits for it (open question 26)", () => {
    const FAILING = { consecutiveFailures: 3, lastErrorCode: "timeout" } as const;
    const running = { status: "running" } as const;
    const globalState = async () => (await open()).data.global.state;
    const startedAt = (runId: string, age: number) =>
      writeRows(db, async (tx) => {
        const values = { startedAt: ago(age) };
        await tx.update(schema.syncRuns).set(values).where(eq(schema.syncRuns.id, runId));
      });

    test.each([
      ["scheduled", 5 * HOUR, "stale"],
      ["scheduled", 4 * MINUTE, "fresh"],
      ["webhook", 5 * HOUR, "stale"],
    ] as const)("a %s sync of the oldest app hides no age", async (trigger, age, state) => {
      const old = synced("old", age);
      await store(old, synced("new", MINUTE));
      await storeRun({ trigger }, [[old, running]]);

      const { data } = await open();

      expect(data.global).toEqual({
        ...{ state, errorCode: null },
        lastSyncedAt: ago(age).toISOString(),
      });
      // The state of the app itself stays that of the overview.
      expect(appOf({ data } as Answer, "old")?.freshness.state).toBe("syncing");
    });

    test.each(["waiting", "deferred", "running"] as const)(
      "Refresh all shows it while the oldest app is %s, and not after it is done",
      async (status) => {
        const [old, other] = [synced("old", 5 * HOUR), synced("new", MINUTE)];
        await store(old, other);
        await storeRun({ trigger: "manual" }, [
          [old, { status }],
          [other, { status: "succeeded" }],
        ]);
        expect(await globalState()).toBe("syncing");

        await writeRows(db, async (tx) => {
          await tx.update(schema.syncRunItems).set({ status: "succeeded" });
          await tx.update(schema.apps).set({ lastSyncedAt: now });
        });
        expect(await globalState()).toBe("fresh");
      },
    );

    test("the sync by DevBoard does not hide that the owner waits too", async () => {
      const old = synced("old", 5 * HOUR);
      await store(old);
      await storeRun({ trigger: "scheduled" }, [[old, running]]);
      await storeRun({ trigger: "manual" }, [[old, { status: "waiting" }]]);

      expect(await globalState()).toBe("syncing");
    });

    test("a run of the owner that was stopped tells nothing", async () => {
      const old = synced("old", 5 * HOUR);
      await store(old);
      await storeRun({ trigger: "manual", status: "stopped" }, [[old, running]]);

      expect(await globalState()).toBe("stale");
    });

    test("a first sync shows it, whoever asked for it and whatever other app was never synced", async () => {
      const first = never("first");
      await store(never("a"), first, never("z"));
      expect(await globalState()).toBe("never");
      await storeRun({ trigger: "scheduled" }, [[first, running]]);

      expect(await globalState()).toBe("syncing");
    });

    test("a refresh of an app that is not the oldest changes nothing", async () => {
      const other = synced("new", MINUTE);
      await store(synced("old", 5 * HOUR), other);
      await storeRun({ trigger: "manual" }, [[other, running]]);

      expect(await globalState()).toBe("stale");
    });

    describe("and only for 30 minutes, so that a stopped worker hides no age (R-036)", () => {
      test.each([
        ["waiting", 6 * HOUR, "stale"],
        ["deferred", 6 * HOUR, "stale"],
        ["running", 6 * HOUR, "stale"],
        ["waiting", 4 * MINUTE, "fresh"],
      ] as const)("with an item that is %s", async (status, age, state) => {
        const old = synced("old", age);
        await store(old);
        const run = await storeRun({ trigger: "manual", startedAt: ago(29 * MINUTE) }, [
          [old, { status }],
        ]);
        expect(await globalState()).toBe("syncing");

        await startedAt(run.id, 31 * MINUTE);
        const { data } = await open();

        expect(data.global).toMatchObject({ state, lastSyncedAt: ago(age).toISOString() });
        // The run goes on, and the app itself is as in the overview.
        expect(data.activeRun?.id).toBe(run.id);
        expect(data.apps[0]?.freshness.state).toBe(status === "running" ? "syncing" : state);
      });

      test.each([
        ["scheduled", "running"],
        ["import", "waiting"],
      ] as const)("a first sync in a %s run is %s", async (trigger, status) => {
        const first = never("first");
        await store(first);
        const run = await storeRun({ trigger, startedAt: ago(29 * MINUTE) }, [[first, { status }]]);
        expect(await globalState()).toBe("syncing");

        await startedAt(run.id, 31 * MINUTE);
        expect(await globalState()).toBe("never");
      });

      test("the newest run counts", async () => {
        const old = synced("old", 6 * HOUR);
        await store(old);
        for (const age of [3 * HOUR, MINUTE, 2 * HOUR]) {
          await storeRun({ trigger: "manual", startedAt: ago(age) }, [
            [old, { status: "waiting" }],
          ]);
        }

        expect(await globalState()).toBe("syncing");
      });

      test("a new sync by DevBoard does not renew the time of the owner's run", async () => {
        const old = synced("old", 6 * HOUR);
        await store(old);
        await storeRun({ trigger: "manual", startedAt: ago(3 * HOUR) }, [
          [old, { status: "waiting" }],
        ]);
        await storeRun({ trigger: "scheduled" }, [[old, running]]);

        expect(await globalState()).toBe("stale");
      });
    });

    test("the sync error state of the oldest app stays", async () => {
      const old = synced("old", 5 * HOUR, FAILING);
      await store(old);
      await storeRun({ trigger: "manual" }, [[old, running]]);

      expect(await globalState()).toBe("error");
    });
  });

  test("a run that ends while the status is read does not leave its old ages", async () => {
    await store(synced("a", 5 * HOUR));
    const endMeanwhile = async () => {
      await writeRows(db, async (tx) => {
        await tx.update(schema.apps).set({ lastSyncedAt: now });
      });
      return null;
    };

    const { status } = await readSyncStatus(db, { limit: 1 }, endMeanwhile);

    expect(status.global.state).toBe("fresh");
  });

  test("every page counts all apps", async () => {
    const failing = { consecutiveFailures: 3, lastErrorCode: "timeout" } as const;
    await store(
      synced("a", 50 * MINUTE),
      synced("b", MINUTE, failing),
      synced("c", MINUTE, failing),
    );
    const first = await open("?limit=1");
    const second = await open(`?limit=1&cursor=${first.meta.nextCursor}`);

    for (const { data, meta } of [first, second]) {
      expect(data.apps).toHaveLength(1);
      expect(data.global.lastSyncedAt).toBe(ago(50 * MINUTE).toISOString());
      expect(data.appsInError).toBe(2);
      expect(meta.total).toBe(3);
    }
  });

  // The contract has no state for "no app". Question 11 is about the metric, not about this answer.
  test.each([
    ["without an app", []],
    ["with hidden apps only", ["hidden"]],
  ])("%s there is no age and no app", async (_name, hidden) => {
    await store(...hidden.map((name) => synced(name, MINUTE, { visibility: "hidden" })));

    expect(await open()).toMatchObject({
      data: {
        global: { state: "never", lastSyncedAt: null, errorCode: null },
        ...{ appsInError: 0, activeRun: null, apps: [] },
      },
      meta: { nextCursor: null, total: 0 },
    });
  });
});

describe("the state of an app", () => {
  test("error state after 3 failures or an access error", async () => {
    await store(
      synced("two", MINUTE, { consecutiveFailures: 2, lastErrorCode: "github_error" }),
      synced("three", MINUTE, { consecutiveFailures: 3, lastErrorCode: "github_error" }),
      synced("access", MINUTE, { consecutiveFailures: 1, lastErrorCode: "access_revoked" }),
    );

    const { data } = await open();

    expect(statesOf(data.apps)).toEqual({ two: "fresh", three: "error", access: "error" });
    expect(data.appsInError).toBe(2);
  });

  test("the error code of the last sync is given also for an app that is not in the sync error state", async () => {
    await store(synced("a", MINUTE, { consecutiveFailures: 1, lastErrorCode: "timeout" }));

    expect(appOf(await open(), "a")?.freshness).toMatchObject({
      ...{ state: "fresh", errorCode: "timeout" },
    });
  });

  describe("is the same as in the overview", () => {
    async function openBoth() {
      const status = await open();
      const answer = await listApps(
        new Request(new URL("/api/v1/apps", APP_URL), { headers: headersOf(cookie) }),
        { params: Promise.resolve({}) },
      );
      const list = (await answer.json()) as { data: Schemas["App"][] };
      return [status.data.apps, list.data] as const;
    }
    /** Outside the error state the overview gives no code, because one failed sync is none (R-036). */
    const comparable = (apps: readonly { name: string; freshness: Schemas["Freshness"] }[]) =>
      Object.fromEntries(
        apps.map(({ name, freshness: { state, lastSyncedAt, errorCode } }) => [
          name,
          { state, lastSyncedAt, errorCode: state === "error" ? errorCode : null },
        ]),
      );
    async function storeEveryState() {
      const failing = { consecutiveFailures: 3, lastErrorCode: "timeout" } as const;
      const running = synced("running", HOUR);
      const runningError = synced("runningError", HOUR, failing);
      const runningFirst = never("runningFirst");
      const leftBehind = synced("leftBehind", MINUTE);
      await store(
        ...[running, runningError, runningFirst, leftBehind, never("never")],
        ...[never("neverError", failing), synced("future", -HOUR)],
        ...[synced("fresh", 29 * MINUTE), synced("stale", 31 * MINUTE)],
        synced("access", MINUTE, { consecutiveFailures: 1, lastErrorCode: "access_revoked" }),
        synced("failedOnce", MINUTE, { consecutiveFailures: 1, lastErrorCode: "timeout" }),
      );
      const isRunning = { status: "running" } as const;
      await storeRun({}, [
        [running, isRunning],
        [runningError, isRunning],
        [runningFirst, isRunning],
      ]);
      await storeRun({ status: "stopped" }, [[leftBehind, isRunning]]);
    }

    test("in every state", async () => {
      await storeEveryState();

      const [apps, list] = await openBoth();

      expect(statesOf(apps)).toEqual({
        ...{ running: "syncing", runningFirst: "syncing", runningError: "error" },
        ...{ never: "never", neverError: "error", future: "fresh", fresh: "fresh" },
        ...{ stale: "stale", access: "error", failedOnce: "fresh", leftBehind: "fresh" },
      });
      expect(comparable(apps)).toEqual(comparable(list));
    });

    test.each([
      ["during a long partial outage", 45, null, "error"],
      ["after a long partial outage", 75, 40, "never"],
      ["during a short partial outage", 20, null, "never"],
    ] as const)("%s", async (_name, from, to, state) => {
      await storeEveryState();
      await storePauses(partial(from * MINUTE, to === null ? null : to * MINUTE));

      const [apps, list] = await openBoth();

      expect(statesOf(apps)["never"]).toBe(state);
      expect(comparable(apps)).toEqual(comparable(list));
    });
  });

  test("the time of the answer is that of the database, not of the process", async () => {
    const old = synced("a", 5 * MINUTE);
    await store(old);
    vi.useFakeTimers({ toFake: ["Date"], now: now.getTime() + 3 * HOUR });

    try {
      const { data, meta } = await open();

      expect(new Date(meta.serverTime).getTime() - now.getTime()).toBeLessThan(20 * MINUTE);
      expect(data.global.state).toBe("fresh");
      await storeRun({ trigger: "manual" }, [[old, { status: "waiting" }]]);
      expect((await open()).data.global.state).toBe("syncing");
    } finally {
      vi.useRealTimers();
    }
  });

  test("after the clock was set back, a sync in the future counts as fresh", async () => {
    await store(synced("a", -2 * HOUR));

    expect((await open()).data.global).toEqual({
      ...{ state: "fresh", errorCode: null },
      lastSyncedAt: ahead(2 * HOUR).toISOString(),
    });
  });

  test("a suspended connection makes no state of its own: the age tells", async () => {
    await store(synced("a", 42 * MINUTE));
    await writeRows(db, (tx) => insertRows(tx, schema.githubConnection, [{ status: "suspended" }]));

    expect(appOf(await open(), "a")).toMatchObject({
      freshness: { state: "stale", errorCode: null },
      ...NOT_DEFERRED,
    });
  });
});

describe("a partial outage of GitHub", () => {
  test("after 30 minutes of a partial outage every visible app is in the sync error state with the reason github_unavailable", async () => {
    await store(synced("a", 35 * MINUTE), synced("b", 40 * MINUTE), synced("c", 31 * MINUTE));
    await storePauses(partial(31 * MINUTE, null));

    const { data } = await open();

    expect(data.appsInError).toBe(3);
    expect(data.global).toEqual({
      ...{ state: "error", errorCode: "github_unavailable" },
      lastSyncedAt: ago(40 * MINUTE).toISOString(),
    });
    for (const { freshness } of data.apps) {
      expect(freshness).toMatchObject({ state: "error", errorCode: "github_unavailable" });
    }
  });

  test("at 29 minutes no app is", async () => {
    await store(synced("a", 35 * MINUTE));
    await storePauses(partial(29 * MINUTE, null));

    expect((await open()).data).toMatchObject({ appsInError: 0, global: { state: "stale" } });
  });

  test("a newer and shorter pause does not hide the outage_partial row that reached 30 minutes", async () => {
    await store(synced("a", 100 * MINUTE));
    await storePauses(partial(90 * MINUTE, 50 * MINUTE), partial(10 * MINUTE, 5 * MINUTE), {
      ...{ kind: "rate_limit", startedAt: ago(4 * MINUTE), endedAt: null },
    });

    expect((await open()).data.global).toMatchObject({
      ...{ state: "error", errorCode: "github_unavailable" },
    });
  });

  test("an app that was never synced is in the sync error state while a long partial outage lasts, and not after it", async () => {
    await store(never("a"));
    await storePauses(partial(40 * MINUTE, null));
    const during = await open();
    await writeRows(db, async (tx) => {
      await tx.update(schema.syncPauses).set({ endedAt: now });
    });
    const after = await open();

    expect(during.data.global.state).toBe("error");
    expect(after.data.global.state).toBe("never");
  });
});

describe("the active run", () => {
  test("an import gives its progress", async () => {
    const [done, failed, waits] = [never("done"), never("failed"), never("waits")];
    await store(done, failed, waits);
    const run = await storeRun({ trigger: "import", succeeded: 1, failed: 1 }, [
      [done, { status: "succeeded" }],
      [failed, { status: "failed", errorCode: "timeout" }],
      [waits, { status: "waiting" }],
    ]);

    expect((await open()).data.activeRun).toEqual({
      ...{ id: run.id, kind: "import", total: 3, finished: 2 },
    });
  });

  test.each(["scheduled", "webhook"] as const)(
    "a %s run alone gives an empty activeRun",
    async (trigger) => {
      const app = synced("a", MINUTE);
      await store(app);
      await storeRun({ trigger, scope: "app" }, [[app, { status: "running" }]]);

      const { data } = await open();

      expect(data.activeRun).toBeNull();
      expect(statesOf(data.apps)).toEqual({ a: "syncing" });
    },
  );

  test("the run of the owner counts while a scheduled one runs", async () => {
    const app = synced("a", MINUTE);
    await store(app);
    await storeRun({ trigger: "scheduled" }, [[app, { status: "running" }]]);
    await storeRun({ trigger: "manual", scope: "all" }, [[app, { status: "waiting" }]]);

    expect((await open()).data.activeRun).toMatchObject({ kind: "refresh_all", finished: 0 });
  });

  test("an import that had nothing to sync is neither running nor a finished import of 0 apps", async () => {
    await store(synced("a", MINUTE));
    await storeRun({ trigger: "import", status: "completed", finishedAt: now });

    expect((await open()).data.activeRun).toBeNull();
  });

  test("a run whose last apps were hidden is over", async () => {
    const app = never("a", { visibility: "hidden" });
    await store(app);
    await storeRun({ trigger: "import" }, [[app, { status: "waiting" }]]);

    expect((await open()).data.activeRun).toBeNull();
  });
});

describe("an app that waits", () => {
  const RESUMES = 20 * MINUTE;
  const deferred = (after: number) =>
    ({ status: "deferred", deferredReason: "budget", expectedAt: ahead(after) }) as const;
  const storeItem = async (item: ItemValues, run: RunValues = { trigger: "manual" }) => {
    const app = synced("a", MINUTE);
    await store(app);
    await storeRun(run, [[app, item]]);
  };

  test("for the budget has the stored reason and time", async () => {
    await storeItem(deferred(RESUMES));

    expect(appOf(await open(), "a")).toMatchObject({
      deferredReason: "budget",
      expectedAt: ahead(RESUMES).toISOString(),
    });
  });

  test("in several runs has the latest time", async () => {
    const app = synced("a", MINUTE);
    await store(app);
    for (const minutes of [5, 25, 15]) {
      await storeRun({ trigger: "manual" }, [[app, deferred(minutes * MINUTE)]]);
    }
    await storeRun({ trigger: "import" }, [[app, { status: "waiting" }]]);

    expect(appOf(await open(), "a")?.expectedAt).toBe(ahead(25 * MINUTE).toISOString());
  });

  test.each([
    ["waiting", (): ItemValues => ({ status: "waiting" })],
    ["deferred", () => deferred(MINUTE)],
  ] as const)(
    "while GitHub has asked for a pause, a %s app has the reason rate_limit and the expected time, also below 50%% use",
    async (_status, itemOf) => {
      await storeItem(itemOf());
      await storeLimit({ blockedUntil: ahead(RESUMES) });
      await storeLimit({ resource: "graphql" });

      expect(appOf(await open(), "a")).toMatchObject({
        deferredReason: "rate_limit",
        expectedAt: ahead(RESUMES).toISOString(),
      });
    },
  );

  test("the longer pause of the two limits counts", async () => {
    await storeItem({ status: "waiting" });
    await storeLimit({ blockedUntil: ahead(MINUTE) });
    await storeLimit({ resource: "graphql", blockedUntil: ahead(RESUMES) });

    expect(appOf(await open(), "a")?.expectedAt).toBe(ahead(RESUMES).toISOString());
  });

  test("a pause that is over changes nothing", async () => {
    await storeItem({ status: "waiting" });
    await storeLimit({ blockedUntil: ago(MINUTE), refilledAt: ago(HOUR) });

    expect(appOf(await open(), "a")).toMatchObject(NOT_DEFERRED);
  });

  test("after the clock was set back, a pause lasts no longer than when it was stored", async () => {
    await storeItem({ status: "waiting" });
    // Stored when the clock showed 2 hours more, with 20 minutes left.
    await storeLimit({ blockedUntil: ahead(2 * HOUR + RESUMES), refilledAt: ahead(2 * HOUR) });

    const { data, meta } = await open();

    const left = Date.parse(data.apps[0]?.expectedAt ?? "") - Date.parse(meta.serverTime);
    expect(Math.abs(left - RESUMES)).toBeLessThanOrEqual(1);
  });

  test("in one run waits also while it runs in another", async () => {
    const app = synced("a", MINUTE);
    await store(app);
    await storeRun({ trigger: "manual" }, [[app, { status: "waiting" }]]);
    await storeRun({ trigger: "import" }, [[app, { status: "running" }]]);
    await storeLimit({ blockedUntil: ahead(RESUMES) });

    expect(appOf(await open(), "a")?.deferredReason).toBe("rate_limit");
  });

  test("an app that waits for nothing has no reason during a pause", async () => {
    await storeItem({ status: "running" });
    await storeLimit({ blockedUntil: ahead(RESUMES) });

    expect(appOf(await open(), "a")).toMatchObject(NOT_DEFERRED);
  });

  test.each([
    ["that DevBoard started", { trigger: "webhook" }],
    ["that has ended", { trigger: "manual", status: "stopped" }],
  ] as const)("the item of a run %s does not count", async (_name, run) => {
    await storeItem(deferred(RESUMES), run);
    await storeLimit({ blockedUntil: ahead(RESUMES) });

    expect(appOf(await open(), "a")).toMatchObject(NOT_DEFERRED);
  });
});

describe("the answer", () => {
  test("names the visible apps only", async () => {
    const app = make.app({ ownerLogin: "octo", name: "seen", lastSyncedAt: ago(MINUTE) });
    const hidden = synced("secret-name", MINUTE, {
      ...{ visibility: "hidden", consecutiveFailures: 3, lastErrorCode: "access_revoked" },
    });
    await store(app, hidden);

    const answer = await open();

    expect(answer.data.apps).toEqual([
      {
        ...{ appId: app.id, owner: "octo", name: "seen", ...NOT_DEFERRED },
        freshness: { state: "fresh", lastSyncedAt: ago(MINUTE).toISOString(), errorCode: null },
      },
    ]);
    expect(answer.data.appsInError).toBe(0);
    expect(JSON.stringify(answer)).not.toMatch(new RegExp(`secret-name|${hidden.id}`));
  });

  test("nothing shows after everything was deleted, not even an app that was left", async () => {
    const app = synced("a", MINUTE);
    await store(app);
    await storeRun({ trigger: "import" }, [[app, { status: "waiting" }]]);
    await signInWithLock(db, (tx) =>
      tx.update(schema.instanceState).set({ status: "unconfigured" }),
    );

    expect(await open()).toMatchObject({
      data: { activeRun: null, apps: [] },
      meta: { total: 0 },
    });
  });

  test("the pages together are every app once, also if the last app of a page is hidden", async () => {
    await store(...["a", "b", "c", "d", "e"].map((name) => synced(name, MINUTE)));
    const first = await open("?limit=2");
    const last = first.data.apps[1]?.appId ?? "";
    await writeRows(db, async (tx) => {
      await tx
        .update(schema.apps)
        .set({ visibility: "hidden", hiddenAt: now })
        .where(eq(schema.apps.id, last));
    });
    const second = await open(`?limit=2&cursor=${first.meta.nextCursor}`);
    const third = await open(`?limit=2&cursor=${second.meta.nextCursor}`);

    const names = [first, second, third].flatMap(({ data }) => data.apps.map(({ name }) => name));
    expect(names.toSorted()).toEqual(["a", "b", "c", "d", "e"]);
    expect(third.meta.nextCursor).toBeNull();
  });

  test("a page that is just full is the last one", async () => {
    await store(synced("a", MINUTE), synced("b", MINUTE));

    expect((await open("?limit=2")).meta.nextCursor).toBeNull();
  });

  test.each([
    ["?limit=0", "limit"],
    ["?limit=201", "limit"],
    ["?cursor=no-id", "cursor"],
  ])("%s gives 422", async (query, field) => {
    const answer = await request(query);

    expect(await answer.clone().json()).toMatchObject({
      code: "validation_failed",
      errors: [{ field }],
    });
    await expectContractResponse(answer, { method: "GET", path: PATH, status: 422 });
  });

  test("no session, and a session that has ended, give 401", async () => {
    await store(synced("a", MINUTE));
    const without = await request("", null);
    await signInWithLock(db, (tx) => tx.delete(schema.sessions));
    const ended = await request();

    for (const answer of [without, ended]) {
      expect(await answer.clone().text()).not.toContain('"apps"');
      await expectContractResponse(answer, { method: "GET", path: PATH, status: 401 });
    }
  });

  test("a database without its instance_state row is an error, and no empty status", async () => {
    const damaged = { select: () => ({ from: () => ({ leftJoin: () => Promise.resolve([]) }) }) };

    await expect(
      readSyncStatus(damaged as never, { limit: 200 }, () => Promise.resolve(null)),
    ).rejects.toThrow("instance_state");
  });

  test("same number of queries for 10 and 200 apps", async () => {
    const add = (count: number) =>
      store(...Array.from({ length: count }, () => make.app({ lastSyncedAt: now })));
    const query = vi.spyOn(Client.prototype, "query");
    const countQueries = async () => {
      query.mockClear();
      const { data } = await open();
      return { apps: data.apps.length, queries: query.mock.calls.length };
    };
    await add(10);
    await open();

    const few = await countQueries();
    await add(190);
    const many = await countQueries();

    expect([few.apps, many.apps]).toEqual([10, 200]);
    expect(few.queries).toBeGreaterThan(0);
    expect(many.queries).toBe(few.queries);
  });
});
