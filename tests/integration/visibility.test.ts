import { eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as attentionRoute from "@/app/api/v1/apps/[appId]/attention/route";
import * as appRoute from "@/app/api/v1/apps/[appId]/route";
import * as listRoute from "@/app/api/v1/apps/route";
import * as startRoute from "@/app/api/v1/sync-runs/route";
import type * as RequireOwnerModule from "@/features/auth/application/require-owner";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import type * as OverviewModule from "@/features/portfolio/infrastructure/overview";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import { changeSyncInterval, startSyncRun } from "@/features/sync/application";
import type * as QueueAppModule from "@/features/sync/application/ports/queue-app";
import { queueAppSync } from "@/features/sync/application/ports/queue-app";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { deleteWithLock, signInWithLock, writeWithLock } from "@/platform/db/instance-lock";
import { activityItems, apps, instanceState, sessions, syncRuns } from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import type * as JobsModule from "@/platform/jobs";
import { webJobs } from "@/platform/jobs";
import { expectContractResponse } from "@/tests/helpers/contract";
import {
  backendOf,
  deleteEverything,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import { tick } from "@/worker/handlers/tick";
import {
  ago,
  DAY,
  HOUR,
  MINUTE,
  SCHEDULED,
  SHARED,
  startSyncWorld,
  type SyncWorld,
} from "./support/app-sync";
import { LOCK, queue } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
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
vi.mock("@/features/sync/application/ports/queue-app", async (importOriginal) => {
  const original = await importOriginal<typeof QueueAppModule>();
  return { ...original, queueAppSync: vi.fn(original.queueAppSync) };
});

vi.mock("@/features/portfolio/infrastructure/overview", async (importOriginal) => {
  const original = await importOriginal<typeof OverviewModule>();
  return { ...original, readOverview: vi.fn(original.readOverview) };
});

vi.mock("@/platform/jobs", async (importOriginal) => {
  const original = await importOriginal<typeof JobsModule>();
  return { ...original, webJobs: vi.fn(original.webJobs) };
});

type App = components["schemas"]["App"];
type Visibility = App["visibility"];

const PATH = "/api/v1/apps/{appId}";
const NO_ID = "00000000-0000-4000-8000-000000000000";
const JSON_BODY = { "Content-Type": "application/json" };
/** A request of a sync near its end. */
const RELEASES = "GET /repos/{owner}/{repo}/releases";

const postgres = setupPostgres();
let world: SyncWorld;
let db: Database;
let cookie: string;

beforeEach(async () => {
  stubWebSettings();
  captureLog();
  world = await startSyncWorld(postgres, 2);
  db = world.app;
  getWebDatabase.mockReturnValue(db);
  const token = await signInWithLock(db, (tx) => createSession(tx, OWNER));
  cookie = present(sessionCookie(token, APP_URL).split(";")[0]);
  vi.mocked(queueAppSync).mockClear();
});
afterEach(async () => {
  await (await webJobs(db)).stop({ timeoutMs: 1_000 });
});

const headers = (): Record<string, string> => ({
  "Sec-Fetch-Site": "same-origin",
  ...newClient(),
  Cookie: cookie,
});
const contextOf = (appId: string) => ({ params: Promise.resolve({ appId }) });

function change(
  appId: string,
  body: unknown,
  { sent = headers(), stream }: { sent?: Record<string, string>; stream?: ReadableStream } = {},
): Promise<Response> {
  const request = new Request(new URL("/api/v1/apps/one", APP_URL), {
    method: "PATCH",
    headers: { ...JSON_BODY, ...sent },
    body: stream ?? JSON.stringify(body),
    ...(stream && { duplex: "half" }),
  });
  return appRoute.PATCH(request, contextOf(appId));
}
async function set(visibility: Visibility, appId = world.appIdOf()): Promise<App> {
  const answer = await change(appId, { visibility });
  await expectContractResponse(answer, { method: "PATCH", path: PATH, status: 200 });
  return ((await answer.json()) as { data: App }).data;
}
const hide = (appId?: string) => set("hidden", appId);
const unhide = (appId?: string) => set("visible", appId);
async function refuse(answer: Response, status: number, code: string) {
  await expectContractResponse(answer, { method: "PATCH", path: PATH, status });
  expect(await answer.json()).toMatchObject({ code });
}
async function list(visibility: Visibility) {
  const url = new URL(`/api/v1/apps?visibility=${visibility}`, APP_URL);
  const answer = await listRoute.GET(new Request(url, { headers: headers() }), {
    params: Promise.resolve({}),
  });
  const { data, meta } = (await answer.json()) as { data: App[]; meta: { total: number } };
  return { apps: data, ids: data.map(({ id }) => id), total: meta.total };
}
const refresh = (body: unknown) =>
  startRoute.POST(
    new Request(new URL("/api/v1/sync-runs", APP_URL), {
      method: "POST",
      headers: { ...JSON_BODY, ...headers() },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );
const runTick = async () => {
  const { signal } = new AbortController();
  const context = { ...world.context, ticks: { finished: () => {} } };
  await tick(context as never).run(null, { jobId: "", signal, write: writeWithLock });
};
const jobsOf = async (name: string) =>
  (await world.queued(name)).map(({ data, state, priority }) => ({
    appId: (data as { appId: string }).appId,
    state,
    priority,
  }));
const fill = () => world.content({ items: [{ title: "Bug" }], commits: 3 });
/** Runs the job that waits in `app-sync`, and gives the shares that paid for its requests. */
async function runWaiting(): Promise<unknown[]> {
  const before = world.lines.length;
  await world.run(SHARED);
  const paid = world.lines.slice(before).map(({ purpose }) => purpose);
  return [...new Set(paid.filter((purpose) => purpose !== undefined))];
}

describe("hiding", () => {
  test("the app leaves the list, the counts and the scores, and its data stays", async () => {
    fill();
    await world.run();
    const [appId, other] = [world.appIdOf(), world.appIdOf(1)];
    const before = await world.row();

    expect(await hide()).toMatchObject({ id: appId, visibility: "hidden", name: before.name });

    const row = await world.row();
    expect(row).toEqual({
      ...before,
      ...{ visibility: "hidden", hiddenAt: row.hiddenAt },
      syncGeneration: before.syncGeneration + 1,
    });
    expect(Math.abs(Date.now() - present(row.hiddenAt).getTime())).toBeLessThan(MINUTE);
    expect(await world.owner.$count(activityItems)).toBe(1);
    expect(await list("visible")).toMatchObject({ ids: [other], total: 1 });
    expect(await list("hidden")).toMatchObject({ ids: [appId], total: 1 });
    const url = new URL("/api/v1/apps/one/attention", APP_URL);
    const score = await attentionRoute.GET(
      new Request(url, { headers: headers() }),
      contextOf(appId),
    );
    expect(score.status).toBe(404);
    expect(await jobsOf(SHARED)).toEqual([]);
  });

  test("the answer is the app as the list shows it, with what waits", async () => {
    const createdAt = ago(20 * DAY).toISOString();
    world.content({
      items: [{ title: "Fix", kind: "pull", author: "demo-contributor", createdAt }],
    });
    await world.run();
    const app = await hide();
    expect(app.attention.reason).toContain("PR #1");
    expect((await list("hidden")).apps).toEqual([app]);
  });

  test("it needs no pg-boss", async () => {
    vi.mocked(webJobs).mockClear();
    await hide();
    expect(webJobs).not.toHaveBeenCalled();
  });

  test("a hidden app is not picked by the tick", async () => {
    await hide();
    await runTick();
    expect((await jobsOf(SCHEDULED)).map(({ appId }) => appId)).toEqual([world.appIdOf(1)]);
  });

  test("a running sync of a hidden app is discarded", async () => {
    fill();
    await world.run(SCHEDULED, { gateway: world.interruptedAt(RELEASES, () => hide()) });
    expect(await world.row()).toMatchObject({
      ...{ visibility: "hidden", lastSyncedAt: null, lastAttemptAt: null },
      consecutiveFailures: 0,
    });
    expect(await world.owner.$count(activityItems)).toBe(0);
    expect(await world.events()).toEqual([]);
  });

  test("a job that already waits asks GitHub for nothing", async () => {
    const jobs = await webJobs(db);
    await queue(jobs, db, world.appIdOf(), "webhook");
    await hide();
    world.requests();
    await world.run(SHARED);
    expect(world.requests()).toEqual([]);
  });

  test("a refresh whose last app is hidden ends", async () => {
    const appIds = [world.appIdOf()];
    await writeWithLock(db, LOCK, (tx) => startSyncRun(tx, { kind: "refresh_app", appIds }));
    await hide();
    await runTick();
    const [run] = await db.select().from(syncRuns);
    expect(run?.status).toBe("completed");
    expect((await jobsOf(SHARED)).filter(({ appId }) => appId === appIds[0])).toEqual([]);
  });
});

describe("unhiding", () => {
  test("unhide makes the app due at once", async () => {
    // An app that was never synced would wait for the job of the unhide only.
    await world.setApp({ nextSyncAt: ago(-HOUR), lastSyncedAt: ago(HOUR) });
    await hide();
    const { syncGeneration } = await world.row();

    expect(await unhide()).toMatchObject({ id: world.appIdOf(), visibility: "visible" });

    const row = await world.row();
    expect(row).toMatchObject({ visibility: "visible", hiddenAt: null, syncGeneration });
    expect(row.nextSyncAt.getTime()).toBeLessThanOrEqual(Date.now() + 1_000);
    expect(await list("visible")).toMatchObject({ total: 2 });
    await runTick();
    expect((await jobsOf(SCHEDULED)).map(({ appId }) => appId)).toContain(world.appIdOf());
  });

  test("unhide queues the app through sync/queue-app", async () => {
    await hide();
    expect(queueAppSync).not.toHaveBeenCalled();
    await unhide();
    expect(queueAppSync).toHaveBeenCalledTimes(1);
    expect(vi.mocked(queueAppSync).mock.calls[0]?.[1]).toMatchObject({ appId: world.appIdOf() });
    expect(await jobsOf(SHARED)).toEqual([
      { appId: world.appIdOf(), state: "created", priority: 10 },
    ]);
  });

  test("its sync pays as a manual one, and its result is stored", async () => {
    fill();
    await hide();
    await unhide();
    expect(await runWaiting()).toEqual(["manual"]);
    expect((await world.row()).lastSyncedAt).not.toBeNull();
  });

  test("the app stays hidden if its sync cannot be queued", async () => {
    await hide();
    await webJobs(db);
    await world.owner.execute(sql`revoke insert on all tables in schema pgboss from devboard_app`);
    const answer = await change(world.appIdOf(), { visibility: "visible" });
    const text = await answer.clone().text();
    await refuse(answer, 500, "internal_error");
    expect(text).not.toMatch(/pgboss|42501/i);
    expect(await world.row()).toMatchObject({ visibility: "hidden" });
  });

  test("one free connection is enough, also before pg-boss knows its queues", async () => {
    await world.setApp({ visibility: "hidden", hiddenAt: new Date() });
    const taken = await Promise.all(Array.from({ length: 9 }, () => db.$client.connect()));
    try {
      await unhide();
    } finally {
      for (const client of taken) client.release();
    }
    expect(await jobsOf(SHARED)).toHaveLength(1);
  });

  test("a session that ends while pg-boss starts changes nothing", async () => {
    await hide();
    vi.mocked(webJobs).mockImplementationOnce(async (...given) => {
      await deleteWithLock(db, (tx) => tx.delete(sessions));
      return webJobs(...given);
    });
    await refuse(await change(world.appIdOf(), { visibility: "visible" }), 401, "unauthenticated");
    expect(await world.row()).toMatchObject({ visibility: "hidden" });
  });

  test("as many first requests as the pool has connections do not block each other", async () => {
    const ids: string[] = [];
    for (let n = 0; n < 10; n++) {
      const name = `hidden-${n}`;
      ids.push(
        await insertApp(world.database, { name, visibility: "hidden", hiddenAt: new Date() }),
      );
    }
    expect(db.$client.options.max).toBe(10);
    await Promise.all(ids.map((appId) => unhide(appId)));
    expect((await jobsOf(SHARED)).map(({ appId }) => appId).toSorted()).toEqual(ids.toSorted());
  });
});

describe("one change after the other", () => {
  test("the same change again does nothing", async () => {
    await hide();
    const hidden = await world.row();
    await hide();
    expect(await world.row()).toEqual(hidden);

    await unhide();
    await world.setApp({ nextSyncAt: ago(-HOUR) });
    const visible = await world.row();
    await unhide();
    expect(await world.row()).toEqual(visible);
    expect(queueAppSync).toHaveBeenCalledTimes(1);
  });

  test("a hide and its undo during a sync discard that sync, and the next one stores", async () => {
    fill();
    const gateway = world.interruptedAt(RELEASES, async () => {
      await hide();
      await unhide();
    });
    await world.run(SHARED, { gateway, priority: "webhook" });
    expect(await world.row()).toMatchObject({ visibility: "visible", lastSyncedAt: null });
    expect((await jobsOf(SHARED)).filter(({ state }) => state === "created")).toEqual([
      { appId: world.appIdOf(), state: "created", priority: 10 },
    ]);

    expect(await runWaiting()).toEqual(["manual"]);
    expect((await world.row()).lastSyncedAt).not.toBeNull();
  });

  test("a job that waited before becomes the one of the undo", async () => {
    await queue(await webJobs(db), db, world.appIdOf(), "webhook");
    await hide();
    await unhide();
    expect(await jobsOf(SHARED)).toEqual([
      { appId: world.appIdOf(), state: "created", priority: 10 },
    ]);
  });

  /** Runs once, after the change is stored and before the list is read for the answer. */
  const afterChange = (act: () => unknown) =>
    vi.mocked(readOverview).mockImplementationOnce(async (...given) => {
      await act();
      return readOverview(...given);
    });

  test("the answer says what is true now if the app was changed again meanwhile", async () => {
    afterChange(() => world.setApp({ visibility: "visible", hiddenAt: null }));
    expect(await hide()).toMatchObject({ id: world.appIdOf(), visibility: "visible" });
  });

  test("an app that is purged right after the change is not found", async () => {
    const appId = world.appIdOf();
    afterChange(() => world.owner.delete(apps).where(eq(apps.id, appId)));
    await refuse(await change(appId, { visibility: "hidden" }), 404, "not_found");
  });

  test("two undos at the same moment queue one sync", async () => {
    await hide();
    await Promise.all([unhide(), unhide()]);
    expect(queueAppSync).toHaveBeenCalledTimes(1);
    expect(await jobsOf(SHARED)).toHaveLength(1);
  });
});

describe("at the same time", () => {
  /** Keeps every write to this table waiting while `act` runs. Locks on its rows are given. */
  const whileClosed = <T>(table: PgTable, act: (barrier: number) => Promise<T>) =>
    world.owner.transaction(async (transaction) => {
      await transaction.execute(sql`lock table ${table} in share mode`);
      return act(await backendOf(transaction));
    });

  test("a refresh during a hide waits for it and does not find the app", async () => {
    const appId = world.appIdOf();
    await webJobs(db);
    const [hiding, refreshing] = await whileClosed(apps, async (barrier) => {
      const first = track(hide());
      // It has the row of the app, and cannot write it yet.
      const hider = await waitBehind(world.owner, barrier, first, "hold the hide open");
      const second = track(refresh({ scope: "app", appId }));
      await waitBehind(world.owner, hider, second, "wait for the hide");
      return [first, second] as const;
    });
    expect(await hiding.settled).toMatchObject({ status: "fulfilled" });
    expect(await refreshing.settled).toMatchObject({ value: { status: 404 } });
    expect(await db.$count(syncRuns)).toBe(0);
    expect(await jobsOf(SHARED)).toEqual([]);
  });

  test("a hide comes first: the store of a sync waits for it and stores nothing", async () => {
    fill();
    const [read, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const gateway = world.interruptedAt(RELEASES, async () => {
      read.resolve();
      await goOn.promise;
    });
    const syncing = track(world.run(SHARED, { gateway, priority: "webhook" }));
    await read.promise;
    let hiding = track(Promise.resolve<unknown>(undefined));
    await whileClosed(apps, async (barrier) => {
      hiding = track(hide());
      const hider = await waitBehind(world.owner, barrier, hiding, "hold the hide open");
      goOn.resolve();
      await waitBehind(world.owner, hider, syncing, "wait for the hide");
    });
    expect(await hiding.settled).toMatchObject({ status: "fulfilled" });
    expect(await syncing.settled).toMatchObject({ status: "fulfilled" });
    expect(await world.items()).toEqual([]);
    expect(await world.row()).toMatchObject({ visibility: "hidden", lastSyncedAt: null });
  });

  test("a store of a sync comes first: the hide waits for it, and what was stored stays", async () => {
    fill();
    await webJobs(db);
    let syncing = track(Promise.resolve<unknown>(undefined));
    let hiding = track(Promise.resolve<unknown>(undefined));
    await whileClosed(apps, async (barrier) => {
      syncing = track(world.run(SHARED, { priority: "webhook" }));
      const storer = await waitBehind(world.owner, barrier, syncing, "hold the store open");
      hiding = track(hide());
      await waitBehind(world.owner, storer, hiding, "wait for the store");
    });
    expect(await syncing.settled).toMatchObject({ status: "fulfilled" });
    expect(await hiding.settled).toMatchObject({ status: "fulfilled" });
    expect(await world.items()).toHaveLength(1);
    const { visibility, lastSyncedAt } = await world.row();
    expect([visibility, lastSyncedAt === null]).toEqual(["hidden", false]);
  });

  test("a hide during a refresh waits for it, and the next tick ends the run", async () => {
    const appId = world.appIdOf();
    await webJobs(db);
    const [refreshing, hiding] = await whileClosed(syncRuns, async (barrier) => {
      const first = track(refresh({ scope: "app", appId }));
      const refresher = await waitBehind(world.owner, barrier, first, "hold the refresh open");
      const second = track(hide());
      await waitBehind(world.owner, refresher, second, "wait for the refresh");
      return [first, second] as const;
    });
    expect(await refreshing.settled).toMatchObject({ value: { status: 202 } });
    expect(await hiding.settled).toMatchObject({ status: "fulfilled" });
    await runTick();
    expect(await db.select().from(syncRuns)).toMatchObject([{ status: "completed" }]);
  });

  test("a hide, a new interval, Refresh all and a tick that wait for each other all end", async () => {
    const second = present([world.appIdOf(), world.appIdOf(1)].toSorted()[1]);
    await webJobs(db);
    const waiting = await whileClosed(apps, async (barrier) => {
      const hiding = track(hide(second));
      const hider = await waitBehind(world.owner, barrier, hiding, "hold the hide open");
      // Each has the row of the first app, and waits for that of the second one.
      const interval = track(
        writeWithLock(db, { ...LOCK, lock: "no key update" }, (tx) =>
          changeSyncInterval(tx, { minutes: 5 }),
        ),
      );
      const changer = await waitBehind(world.owner, hider, interval, "wait for the hide");
      const refreshing = track(refresh({ scope: "all" }));
      await waitBehind(world.owner, [hider, changer], refreshing, "wait for the hide too");
      return [hiding, interval, refreshing, track(runTick())];
    });
    for (const { settled } of waiting) {
      expect(await settled).toMatchObject({ status: "fulfilled" });
    }
    expect(await list("hidden")).toMatchObject({ ids: [second] });
  });

  test("Refresh all, ticks, hides and unhides do not deadlock", async () => {
    const [first, second] = [world.appIdOf(), world.appIdOf(1)];
    await webJobs(db);
    for (let round = 0; round < 5; round++) {
      const answers = await Promise.all([
        change(first, { visibility: round % 2 ? "visible" : "hidden" }),
        change(second, { visibility: round % 2 ? "hidden" : "visible" }),
        refresh({ scope: "all" }),
        runTick(),
      ]);
      expect(answers.slice(0, 2).map((answer) => answer?.status)).toEqual([200, 200]);
      expect([202, 409]).toContain(answers[2].status);
    }
  });

  test("an unhide that waits for a deletion queues nothing", async () => {
    await hide();
    const appId = world.appIdOf();
    const race = await deletionFirst(world.database, () =>
      change(appId, { visibility: "visible" }),
    );
    const answer = race.writer.status === "fulfilled" ? race.writer.value : undefined;
    await refuse(present(answer), 401, "unauthenticated");
    expect(race.tablesWithRows).toEqual([]);
    expect(queueAppSync).not.toHaveBeenCalled();
  });

  test("an unhide that has the lock first leaves nothing", async () => {
    await hide();
    const race = await writerFirst(world.database, apps, () =>
      change(world.appIdOf(), { visibility: "visible" }),
    );
    expect(race.writer.status).toBe("fulfilled");
    expect(race.tablesWithRows).toEqual([]);
  });

  test("a deletion and a new setup after the last check of the session refuse the change", async () => {
    const appId = world.appIdOf();
    // The first check is that of the kit.
    afterCheck.mockResolvedValueOnce().mockImplementationOnce(async () => {
      await deleteWithLock(db, deleteEverything);
      await db.update(instanceState).set({ status: "active" });
      await insertApp(world.database, { id: appId });
    });
    await refuse(await change(appId, { visibility: "hidden" }), 401, "unauthenticated");
    expect(await world.row()).toMatchObject({ visibility: "visible" });
  });

  test("a session that ends while the body arrives changes nothing", async () => {
    const text = new TextEncoder().encode(JSON.stringify({ visibility: "hidden" }));
    const stream = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          await deleteWithLock(db, (tx) => tx.delete(sessions));
          controller.enqueue(text);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const answer = await change(world.appIdOf(), null, { stream });
    await refuse(answer, 401, "unauthenticated");
    expect(await world.row()).toMatchObject({ visibility: "visible" });
  });
});

describe("what is refused", () => {
  test.each([NO_ID, "one", "1' or '1'='1"])("an unknown ID gives 404: %s", async (appId) => {
    await refuse(await change(appId, { visibility: "hidden" }), 404, "not_found");
    expect(await list("visible")).toMatchObject({ total: 2 });
  });

  test.each([{}, { visibility: "gone" }, { visibility: "hidden", name: "x" }])(
    "the body %j",
    async (body) => {
      await refuse(await change(world.appIdOf(), body), 422, "validation_failed");
    },
  );

  test("a request without the session of the owner, or from another site", async () => {
    const body = { visibility: "hidden" };
    const anonymous = { "Sec-Fetch-Site": "same-origin", ...newClient() };
    await refuse(await change(world.appIdOf(), body, { sent: anonymous }), 401, "unauthenticated");
    const foreign = { ...headers(), "Sec-Fetch-Site": "cross-site" };
    await refuse(await change(world.appIdOf(), body, { sent: foreign }), 403, "csrf_rejected");
    expect(await world.row()).toMatchObject({ visibility: "visible" });
  });
});
