import { asc, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as runRoute from "@/app/api/v1/sync-runs/[runId]/route";
import * as retryRoute from "@/app/api/v1/sync-runs/[runId]/retry/route";
import * as startRoute from "@/app/api/v1/sync-runs/route";
import type * as RequireOwnerModule from "@/features/auth/application/require-owner";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { createSyncRuns, type RunItemEnd } from "@/features/sync/application/runs";
import { runStore } from "@/features/sync/infrastructure/runs";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { deleteWithLock, signInWithLock, writeWithLock } from "@/platform/db/instance-lock";
import { instanceState, sessions, syncRuns } from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { JOBS, webJobs } from "@/platform/jobs";
import { expectContractResponse } from "@/tests/helpers/contract";
import {
  backendOf,
  deleteEverything,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { tick } from "@/worker/handlers/tick";
import { activeInstance, jobRows, LOCK, queue } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { insertApp, present } from "./support/schema";
import { APP_URL, captureLog, newClient, OWNER, stubWebSettings } from "./support/web";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));

const { afterCheck } = vi.hoisted(() => ({ afterCheck: vi.fn(async () => {}) }));
// Lets something happen between a check of the session and the write.
vi.mock("@/features/auth/application/require-owner", async (importOriginal) => {
  const original = await importOriginal<typeof RequireOwnerModule>();
  return {
    ...original,
    requireOwner: (...given: Parameters<typeof original.requireOwner>) =>
      original.requireOwner(...given).then(afterCheck),
  };
});

type SyncRun = components["schemas"]["SyncRun"];

const PATH = "/api/v1/sync-runs";
const SAME_ORIGIN = { "Sec-Fetch-Site": "same-origin" };
const NO_ID = "00000000-0000-4000-8000-000000000000";
const LATER = new Date("2030-01-01T14:00:00Z");
const { generation } = LOCK;
const ALL = { scope: "all" };

const postgres = setupPostgres();
const runs = createSyncRuns(runStore);
let database: TestDatabase;
let db: Database;
let cookie: string;
let lines: Record<string, unknown>[];

beforeEach(async () => {
  stubWebSettings();
  lines = captureLog();
  database = await activeInstance(postgres);
  db = database.app;
  getWebDatabase.mockReturnValue(db);
  const token = await signInWithLock(db, (tx) => createSession(tx, OWNER));
  cookie = present(sessionCookie(token, APP_URL).split(";")[0]);
});
afterEach(async () => {
  await (await webJobs(db)).stop({ timeoutMs: 1_000 });
});

const headers = () => ({ ...SAME_ORIGIN, ...newClient(), Cookie: cookie });
const request = (path: string, method: string, init: RequestInit = {}) =>
  new Request(new URL(path, APP_URL), { method, headers: headers(), ...init });
const contextOf = (runId: string) => ({ params: Promise.resolve({ runId }) });

function send(body: unknown, sent: Record<string, string> = headers()): Promise<Response> {
  const type = { "Content-Type": "application/json" };
  const init = { headers: { ...type, ...sent }, body: JSON.stringify(body) };
  return startRoute.POST(request(PATH, "POST", init), { params: Promise.resolve({}) });
}
const sendRetry = (runId: string, init?: RequestInit) =>
  retryRoute.POST(request(`${PATH}/${NO_ID}/retry`, "POST", init), contextOf(runId));
const sendRead = (runId: string, init?: RequestInit) =>
  runRoute.GET(request(`${PATH}/${NO_ID}`, "GET", init), contextOf(runId));

const PATHS = {
  start: { method: "POST", path: PATH },
  retry: { method: "POST", path: `${PATH}/{runId}/retry` },
  read: { method: "GET", path: `${PATH}/{runId}` },
};
/** Checks an answer against the contract, and gives its run. */
async function runOf(answer: Response, route: keyof typeof PATHS): Promise<SyncRun> {
  await expectContractResponse(answer, { ...PATHS[route], status: route === "read" ? 200 : 202 });
  const { data } = (await answer.json()) as { data: SyncRun };
  if (route !== "read") expect(answer.headers.get("location")).toBe(`${PATH}/${data.id}`);
  return data;
}
async function refuse(answer: Response, route: keyof typeof PATHS, status: number, code: string) {
  await expectContractResponse(answer, { ...PATHS[route], status });
  expect(await answer.json()).toMatchObject({ code });
}
const refresh = async (body: unknown) => runOf(await send(body), "start");
const read = async (runId: string) => runOf(await sendRead(runId), "read");
const refreshApp = (appId: string) => refresh({ scope: "app", appId });

async function addApps(count: number, values: Parameters<typeof insertApp>[1] = {}) {
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) {
    ids.push(await insertApp(database, { ...values, name: `app-${n}` }));
  }
  return ids.toSorted();
}
const addHidden = () => insertApp(database, { visibility: "hidden", hiddenAt: new Date() });
/** What the job of T-053 does around its requests. */
async function sync(
  appId: string,
  end: RunItemEnd,
  automatic: "scheduled" | "webhook" = "webhook",
) {
  await runs.endItems(
    db,
    present(await runs.startItems(db, { appId, generation, automatic })),
    end,
  );
}
const allRuns = () => db.select().from(syncRuns).orderBy(asc(syncRuns.startedAt));
const queued = async () =>
  (await jobRows(db, JOBS.appSync.queue)).map(({ data, priority }) => ({
    ...(data as { appId: string }),
    priority,
  }));
const byApp = (a: { appId: string }, b: { appId: string }) => (a.appId < b.appId ? -1 : 1);

describe("a start", () => {
  test("202 with Location", async () => {
    const [first, second] = (await addApps(2)) as [string, string];
    await addHidden();

    const run = await refresh(ALL);

    expect(run).toMatchObject({
      kind: "refresh_all",
      status: "queued",
      total: 2,
      finishedAt: null,
    });
    expect(run.items.map(({ appId }) => appId).toSorted()).toEqual([first, second]);
    expect((await queued()).toSorted(byApp)).toEqual([
      { appId: first, priority: 10 },
      { appId: second, priority: 10 },
    ]);
    expect(await read(run.id)).toEqual(run);
  });

  test("one app", async () => {
    const [appId] = (await addApps(2)) as [string, string];

    const run = await refreshApp(appId);

    expect(run).toMatchObject({ kind: "refresh_app", total: 1, items: [{ appId }] });
    expect(await queued()).toEqual([{ appId, priority: 10 }]);
  });

  test("more apps than an answer shows are all queued", async () => {
    const ids = await addApps(203);

    const run = await refresh(ALL);

    expect(run.total).toBe(203);
    expect(run.items).toHaveLength(200);
    expect((await queued()).map(({ appId }) => appId).toSorted()).toEqual(ids);
  });

  test("a second start returns the active run", async () => {
    const [appId] = (await addApps(2)) as [string, string];
    const [all, one] = [await refresh(ALL), await refreshApp(appId)];

    expect((await refresh(ALL)).id).toBe(all.id);
    expect((await refreshApp(appId)).id).toBe(one.id);

    expect(await allRuns()).toHaveLength(2);
    expect(await queued()).toHaveLength(2);
  });

  test("two starts at the same moment give one run", async () => {
    await addApps(3);

    const [one, other] = await Promise.all([refresh(ALL), refresh(ALL)]);

    expect(one.id).toBe(other.id);
    expect(await queued()).toHaveLength(3);
  });

  test("no visible app gives 409", async () => {
    await addHidden();

    await refuse(await send(ALL), "start", 409, "no_visible_apps");

    expect(await allRuns()).toEqual([]);
  });

  test("an app that is unknown or hidden gives 404", async () => {
    await addApps(1);
    for (const appId of [await addHidden(), NO_ID, "no-uuid", "\0"]) {
      await refuse(await send({ scope: "app", appId }), "start", 404, "not_found");
    }
    expect(await allRuns()).toEqual([]);
    expect(await queued()).toEqual([]);
  });

  test("Refresh all during a scheduled run gives refresh_all", async () => {
    const [appId] = (await addApps(1)) as [string];
    await runs.startItems(db, { appId, generation, automatic: "scheduled" });
    expect(await runs.readActive(db)).toBeNull();

    const run = await refresh(ALL);

    expect(run.kind).toBe("refresh_all");
    expect(await runs.readActive(db)).toMatchObject({ id: run.id, kind: "refresh_all" });
  });

  test("a refresh raises the priority of a waiting import job from 3 to 10", async () => {
    const [appId] = (await addApps(1)) as [string];
    await queue(await webJobs(db), db, appId, "import");
    expect(await queued()).toEqual([{ appId, priority: 3 }]);

    await refreshApp(appId);

    expect(await queued()).toEqual([{ appId, priority: 10 }]);
  });

  // The job of T-053 sets the count to 0 when the sync has succeeded.
  test("a refresh of an app with 5 failures runs at once", async () => {
    const [appId] = (await addApps(1, { consecutiveFailures: 5, nextSyncAt: LATER })) as [string];

    await refreshApp(appId);

    expect(await queued()).toEqual([{ appId, priority: 10 }]);
  });
});

describe("the result", () => {
  test("an open breaker fails at once with github_unavailable", async () => {
    const [appId] = (await addApps(1)) as [string];
    const { id } = await refreshApp(appId);

    await sync(appId, { kind: "outage", durationMs: 12 });

    expect(await read(id)).toMatchObject({
      ...{ status: "completed", failed: 1 },
      items: [{ appId, status: "failed", errorCode: "github_unavailable" }],
    });
  });

  test("a rate-limit pause defers", async () => {
    const [appId] = (await addApps(1)) as [string];
    const { id } = await refreshApp(appId);

    await sync(appId, { kind: "deferred", reason: "rate_limit", expectedAt: LATER });

    const run = await read(id);
    expect(run).toMatchObject({
      ...{ status: "running", failed: 0, finishedAt: null },
      items: [{ status: "deferred", deferredReason: "rate_limit", errorCode: null }],
    });
    expect(run.items[0]?.expectedAt).toBe(LATER.toISOString());
    expect((await refreshApp(appId)).id).toBe(id);
  });

  test("a sync that DevBoard started by itself is not found", async () => {
    const [appId] = (await addApps(1)) as [string];
    await runs.startItems(db, { appId, generation, automatic: "webhook" });
    const [run] = await allRuns();

    await refuse(await sendRead(present(run).id), "read", 404, "not_found");
    await refuse(await sendRetry(present(run).id), "retry", 404, "not_found");
  });

  test("an unknown run is not found, whatever its ID looks like", async () => {
    for (const runId of [NO_ID, "no-uuid", "\0"]) {
      await refuse(await sendRead(runId), "read", 404, "not_found");
      await refuse(await sendRetry(runId), "retry", 404, "not_found");
    }
    await refuse(await sendRead("x".repeat(65)), "read", 422, "validation_failed");
    await refuse(await sendRetry("x".repeat(65)), "retry", 422, "validation_failed");
  });
});

describe("a retry", () => {
  const OK: RunItemEnd = { kind: "succeeded", durationMs: 9 };
  const REVOKED: RunItemEnd = { kind: "failed", errorCode: "access_revoked", durationMs: 9 };
  /** The worker has taken every job. */
  const takeJobs = () => database.owner.execute(sql`update pgboss.job set state = 'completed'`);
  const waiting = async () =>
    (await jobRows(db, JOBS.appSync.queue))
      .filter(({ state }) => state === "created")
      .map(({ data, priority }) => ({ ...(data as object), priority }));

  test("only the apps that failed get a new run", async () => {
    const [good, bad] = (await addApps(2)) as [string, string];
    const { id } = await refresh(ALL);
    expect((await runOf(await sendRetry(id), "retry")).id).toBe(id);
    await takeJobs();
    await sync(good, OK);
    await sync(bad, REVOKED);

    const again = await runOf(await sendRetry(id), "retry");

    expect(again).toMatchObject({ kind: "refresh_all", status: "queued", total: 1 });
    expect(again.items).toMatchObject([{ appId: bad, status: "waiting" }]);
    expect(again.id).not.toBe(id);
    expect(await waiting()).toEqual([{ appId: bad, priority: 10 }]);
  });

  test("the retry of an import keeps the priority of an import", async () => {
    const [appId] = (await addApps(1)) as [string];
    const [run] = await db
      .insert(syncRuns)
      .values({ trigger: "import", scope: "all", status: "completed", total: 1, failed: 1 })
      .returning({ id: syncRuns.id });
    const { id } = present(run);
    await db.execute(sql`
      insert into sync_run_items (run_id, app_id, status, error_code)
      values (${id}, ${appId}, 'failed', 'timeout')`);

    expect(await runOf(await sendRetry(id), "retry")).toMatchObject({ kind: "import" });

    expect(await waiting()).toEqual([{ appId, priority: 3 }]);
  });

  test("a run without a failure has nothing to retry", async () => {
    const [appId] = (await addApps(1)) as [string];
    const { id } = await refreshApp(appId);
    await sync(appId, OK);

    await refuse(await sendRetry(id), "retry", 404, "not_found");
  });
});

describe("the guards", () => {
  test("nothing starts without the session of the owner", async () => {
    await addApps(1);
    const stranger = { ...SAME_ORIGIN, ...newClient() };

    await refuse(await send(ALL, stranger), "start", 401, "unauthenticated");
    await refuse(await sendRetry(NO_ID, { headers: stranger }), "retry", 401, "unauthenticated");
    await refuse(await sendRead(NO_ID, { headers: stranger }), "read", 401, "unauthenticated");

    expect(await allRuns()).toEqual([]);
  });

  test("another site cannot start a refresh", async () => {
    await addApps(1);
    const foreign = { ...headers(), "Sec-Fetch-Site": "cross-site" };

    await refuse(await send(ALL, foreign), "start", 403, "csrf_rejected");
    await refuse(await sendRetry(NO_ID, { headers: foreign }), "retry", 403, "csrf_rejected");

    expect(await allRuns()).toEqual([]);
  });

  test("the eleventh start in a minute is refused", async () => {
    await addApps(1);
    const client = headers();
    for (let n = 0; n < 10; n++) await runOf(await send(ALL, client), "start");

    await refuse(await send(ALL, client), "start", 429, "rate_limited");
  });

  test.each([
    {},
    { scope: "some" },
    { scope: "app" },
    { scope: "app", appId: "" },
    { scope: "app", appId: "x".repeat(65) },
    { scope: "app", appId: 1 },
    { scope: "all", appId: NO_ID },
    { scope: "all", force: true },
  ])("the body %j is refused", async (body) => {
    await refuse(await send(body), "start", 422, "validation_failed");
  });

  test("a session that ends while the body arrives starts nothing", async () => {
    await addApps(1);
    const text = new TextEncoder().encode(JSON.stringify(ALL));
    // The kit has checked the session when it reads the body.
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          await deleteWithLock(db, (tx) => tx.delete(sessions));
          controller.enqueue(text);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const init = { headers: { ...headers(), "Content-Type": "application/json" }, body };
    const sent = new Request(new URL(PATH, APP_URL), {
      ...init,
      method: "POST",
      duplex: "half",
    } as RequestInit);

    const answer = await startRoute.POST(sent, { params: Promise.resolve({}) });

    await refuse(answer, "start", 401, "unauthenticated");
    expect(await allRuns()).toEqual([]);
  });
});

describe("at the same time", () => {
  test("a refresh that waits for a deletion writes nothing", async () => {
    const [appId] = (await addApps(1)) as [string];
    await webJobs(db);

    const race = await deletionFirst(database, () => send({ scope: "app", appId }));

    const answer = race.writer.status === "fulfilled" ? race.writer.value : undefined;
    await refuse(present(answer), "start", 404, "not_found");
    expect(race.tablesWithRows).toEqual([]);
  });

  test("a deletion and a new setup after the last check of the session refuse the refresh", async () => {
    await addApps(1);
    // The first check is that of the kit.
    afterCheck.mockResolvedValueOnce().mockImplementationOnce(async () => {
      await deleteWithLock(db, deleteEverything);
      await db.update(instanceState).set({ status: "active" });
      await addApps(1);
    });

    await refuse(await send(ALL), "start", 409, "no_visible_apps");

    expect(await allRuns()).toEqual([]);
  });

  test("a refresh that has the lock first leaves nothing", async () => {
    await addApps(2);
    await webJobs(db);

    const race = await writerFirst(database, syncRuns, () => refresh(ALL));

    expect(race.writer.status).toBe("fulfilled");
    expect(race.tablesWithRows).toEqual([]);
  });

  test("Refresh all and a tick that queue jobs for the same apps at the same time do not deadlock", async () => {
    const ids = await addApps(3, {
      ...{ consecutiveFailures: 1, nextSyncAt: new Date(0) },
      // Otherwise the tick leaves them out, because their first sync has a job.
      lastSyncedAt: new Date(0),
    });
    const jobs = await webJobs(db);
    for (const appId of ids) await queue(jobs, db, appId, "import");
    const { run } = tick({
      ...{ database: db, jobs, ticks: { finished: () => {} } },
    } as unknown as WorkerContext);
    const { signal } = new AbortController();

    // Each holds the row of the first job, or waits for it, while the second one is taken.
    const [refreshed, ticked] = await database.owner.transaction(async (barrier) => {
      await barrier.execute(sql`
        select 1 from pgboss.job where singleton_key = ${present(ids[1])} for update`);
      const refreshing = track(refresh(ALL));
      const pid = await waitBehind(
        database.owner,
        await backendOf(barrier),
        refreshing,
        "wait for the second job",
      );
      const ticking = track(
        Promise.resolve(run(null, { jobId: "", signal, write: writeWithLock })),
      );
      await waitBehind(database.owner, pid, ticking, "wait for the refresh");
      return [refreshing, ticking] as const;
    });

    expect(await refreshed.settled).toMatchObject({ status: "fulfilled" });
    expect(await ticked.settled).toMatchObject({ status: "fulfilled" });
    expect((await queued()).toSorted(byApp)).toEqual(ids.map((appId) => ({ appId, priority: 10 })));
  });
});

describe("the first jobs of web", () => {
  test("as many first starts as the pool has connections do not block each other", async () => {
    const ids = await addApps(10);
    expect(db.$client.options.max).toBe(10);

    const started = await Promise.all(ids.map((appId) => refreshApp(appId)));

    expect(new Set(started.map(({ id }) => id)).size).toBe(10);
    expect((await queued()).map(({ appId }) => appId).toSorted()).toEqual(ids);
  });

  test("a queue that cannot be prepared gives 500, and the next start tries again", async () => {
    await addApps(1);
    const refuseQueues = (right: "revoke" | "grant") =>
      database.owner.execute(
        right === "revoke"
          ? sql`revoke update on pgboss.queue from devboard_app`
          : sql`grant update on pgboss.queue to devboard_app`,
      );
    await refuseQueues("revoke");

    const answer = await send(ALL);

    const text = await answer.clone().text();
    await refuse(answer, "start", 500, "internal_error");
    expect(text).not.toMatch(/pgboss|queue|42501/i);
    expect(lines.at(-1)).toMatchObject({ level: "error", status: 500 });
    expect(await allRuns()).toEqual([]);

    await refuseQueues("grant");
    await refresh(ALL);
    expect(await queued()).toHaveLength(1);
  });
});
