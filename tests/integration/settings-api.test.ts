import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import * as limitsRoute from "@/app/api/v1/rate-limits/route";
import * as settingsRoute from "@/app/api/v1/settings/route";
import type * as RequireOwnerModule from "@/features/auth/application/require-owner";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { changeSyncInterval } from "@/features/sync/application/ports/change-interval";
import type * as ChangeInterval from "@/features/sync/application/ports/change-interval";
import { createResultWriter } from "@/features/sync/application/record-result";
import { lockApp, readSyncStart } from "@/features/sync/infrastructure/store";
import type * as ConfigModule from "@/platform/config";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { deleteWithLock, signInWithLock, writeWithLock } from "@/platform/db/instance-lock";
import {
  apps,
  githubConnection,
  instanceState,
  rateLimitState,
  sessions,
  webhookDeliveries,
} from "@/platform/db/schema";
import { expectContractResponse } from "@/tests/helpers/contract";
import {
  deleteEverything,
  deletionFirst,
  tablesWithRows,
  writerFirst,
} from "@/tests/support/deletion-race";
import type { WorkerContext } from "@/worker/context";
import { tick } from "@/worker/handlers/tick";
import { activeInstance, start } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { insertApp, present } from "./support/schema";
import { APP_URL, newClient, OWNER, stubWebSettings } from "./support/web";

const { getWebDatabase, configured } = vi.hoisted(() => ({
  getWebDatabase: vi.fn<() => Database>(),
  configured: { githubWebhookSecret: undefined as string | undefined },
}));
// The real one reads the environment only once.
vi.mock("@/platform/config", async (importOriginal) => {
  const original = await importOriginal<typeof ConfigModule>();
  return {
    ...original,
    getConfig: (name: "web") => ({ ...original.getConfig(name), ...configured }),
  };
});
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
vi.mock("@/features/sync/application/ports/change-interval", async (importOriginal) => {
  const original = await importOriginal<typeof ChangeInterval>();
  return { changeSyncInterval: vi.fn(original.changeSyncInterval) };
});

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

const SETTINGS = "/api/v1/settings";
const LIMITS = "/api/v1/rate-limits";
const SAME_ORIGIN = { "Sec-Fetch-Site": "same-origin" };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WEBHOOK_SECRET = "marker-webhook-secret-of-the-test";

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;
let cookie: string;

beforeEach(async () => {
  stubWebSettings();
  configured.githubWebhookSecret = undefined;
  vi.mocked(changeSyncInterval).mockClear();
  database = await activeInstance(postgres);
  db = database.app;
  getWebDatabase.mockReturnValue(db);
  const token = await signInWithLock(db, (tx) => createSession(tx, OWNER));
  cookie = present(sessionCookie(token, APP_URL).split(";")[0]);
});

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
const headers = () => ({ ...SAME_ORIGIN, ...newClient(), Cookie: cookie });
const context = { params: Promise.resolve({}) };
const get = (path: typeof SETTINGS | typeof LIMITS, sent: Record<string, string> = headers()) => {
  const { GET } = path === SETTINGS ? settingsRoute : limitsRoute;
  return GET(new Request(new URL(path, APP_URL), { headers: sent }), context);
};
const patch = (body: unknown, sent: Record<string, string> = headers()) =>
  settingsRoute.PATCH(
    new Request(new URL(SETTINGS, APP_URL), {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...sent },
      body: JSON.stringify(body),
    }),
    context,
  );
const change = (syncIntervalMinutes: unknown) => patch({ syncIntervalMinutes });

async function dataOf(answer: Response, method: "GET" | "PATCH", path: string): Promise<unknown> {
  await expectContractResponse(answer, { method, path, status: 200 });
  const { data } = (await answer.json()) as { data: unknown };
  return data;
}
async function refuse(answer: Response, method: "GET" | "PATCH", status: number, code: string) {
  await expectContractResponse(answer, { method, path: SETTINGS, status });
  expect(await answer.json()).toMatchObject({ code });
}
const readSettings = async () => dataOf(await get(SETTINGS), "GET", SETTINGS);
const readLimits = async () => dataOf(await get(LIMITS), "GET", LIMITS);
const storedInterval = async () =>
  (await db.select({ minutes: instanceState.syncIntervalMinutes }).from(instanceState))[0]?.minutes;

describe("the settings", () => {
  test("a new instance has the defaults, and its webhooks are not configured", async () => {
    expect(await readSettings()).toEqual({
      ...{ syncIntervalMinutes: 15, includeForks: false, includeArchived: true },
      webhooks: { isConfigured: false, lastDeliveryAt: null },
    });
  });

  test("what the instance has stored is shown", async () => {
    await db
      .update(instanceState)
      .set({ syncIntervalMinutes: 10, includeForks: true, includeArchived: false });

    expect(await readSettings()).toMatchObject({
      ...{ syncIntervalMinutes: 10, includeForks: true, includeArchived: false },
    });
  });

  test("lastDeliveryAt is an ISO time", async () => {
    configured.githubWebhookSecret = WEBHOOK_SECRET;
    const waiting = { isConfigured: true, lastDeliveryAt: null };
    expect(await readSettings()).toMatchObject({ webhooks: waiting });
    const last = inMinutes(-2);
    for (const receivedAt of [inMinutes(-30), last, inMinutes(-10)]) {
      const deliveryId = crypto.randomUUID();
      const delivery = { deliveryId, event: "push", outcome: "queued", receivedAt };
      await db.insert(webhookDeliveries).values(delivery);
    }

    const webhooks = { isConfigured: true, lastDeliveryAt: last.toISOString() };
    expect(await readSettings()).toMatchObject({ webhooks });
  });

  test("no answer holds a secret", async () => {
    configured.githubWebhookSecret = WEBHOOK_SECRET;

    for (const answer of [await get(SETTINGS), await change(5)]) {
      expect(answer.status).toBe(200);
      const text = JSON.stringify([...answer.headers]) + (await answer.text());
      expect(text).not.toMatch(/secret|fake|postgres:/i);
    }
  });
});

describe("a change of the interval", () => {
  test.each([5, 10, 15])("%i minutes are saved at once", async (minutes) => {
    const data = await dataOf(await change(minutes), "PATCH", SETTINGS);

    expect(data).toMatchObject({ syncIntervalMinutes: minutes, includeArchived: true });
    expect(await storedInterval()).toBe(minutes);
    expect(await readSettings()).toEqual(data);
  });

  test("a changed interval calls sync/change-interval", async () => {
    const appId = await insertApp(database, {
      lastAttemptAt: inMinutes(-1),
      nextSyncAt: inMinutes(11),
    });

    await change(5);

    expect(changeSyncInterval).toHaveBeenCalledExactlyOnceWith(expect.anything(), { minutes: 5 });
    const [app] = await db.select().from(apps).where(eq(apps.id, appId));
    // One period of 4 minutes after the last start.
    expect(present(app).nextSyncAt.getTime()).toBeLessThan(inMinutes(3.5).getTime());
  });

  test("if the due times cannot be changed, the interval stays", async () => {
    vi.mocked(changeSyncInterval).mockRejectedValueOnce(new Error("of the test"));

    await refuse(await change(5), "PATCH", 500, "internal_error");

    expect(await storedInterval()).toBe(15);
  });

  test("1, 60 and abc give 422", async () => {
    for (const minutes of [1, 60, "abc", "5", 5.5, null]) {
      await refuse(await change(minutes), "PATCH", 422, "validation_failed");
    }
    await refuse(await patch({}), "PATCH", 422, "validation_failed");
    const more = { syncIntervalMinutes: 5, includeForks: true };
    await refuse(await patch(more), "PATCH", 422, "validation_failed");
    expect(await storedInterval()).toBe(15);
    expect(changeSyncInterval).not.toHaveBeenCalled();
  });
});

describe("the rate limits", () => {
  type Row = Partial<typeof rateLimitState.$inferInsert>;
  const store = (resource: "rest" | "graphql", row: Row) =>
    db
      .insert(rateLimitState)
      .values({ resource, limit: 5_000, used: 0, resetAt: inMinutes(30), ...row });

  test("the higher share is returned with its real limit", async () => {
    const resetAt = inMinutes(20);
    await store("graphql", { limit: 5_000, used: 500 });
    await store("rest", { limit: 6_500, used: 1_625, resetAt });

    const rest = {
      ...{ resource: "rest", limit: 6_500, used: 1_625, share: 0.25 },
      resetAt: resetAt.toISOString(),
    };
    expect(await readLimits()).toEqual({
      ...{ state: "normal", resumesAt: null, tighter: rest },
      limits: [rest, expect.objectContaining({ resource: "graphql", share: 0.1 })],
    });
  });

  test("the higher share can be that of GraphQL", async () => {
    await store("rest", { limit: 10_000, used: 1_000 });
    await store("graphql", { used: 900 });

    expect(await readLimits()).toMatchObject({ tighter: { resource: "graphql", share: 0.18 } });
  });

  test.each([
    [1_999, "normal"],
    [2_000, "near_cap"],
    [2_499, "near_cap"],
    [2_500, "paused"],
    [5_100, "paused"],
  ])("%i of 5,000 requests are %s", async (used, state) => {
    const resetAt = inMinutes(20);
    await store("rest", { used, resetAt });

    const resumesAt = state === "paused" ? resetAt.toISOString() : null;
    expect(await readLimits()).toMatchObject({ state, resumesAt });
  });

  test("work goes on when every limit has room again, and GitHub allows it", async () => {
    const [first, second, third] = [inMinutes(10), inMinutes(20), inMinutes(30)];
    await store("rest", { used: 3_000, resetAt: first });
    await store("graphql", { used: 2_600, resetAt: second });
    expect(await readLimits()).toMatchObject({ resumesAt: second.toISOString() });

    await db.update(rateLimitState).set({ blockedUntil: third });
    expect(await readLimits()).toMatchObject({ resumesAt: third.toISOString() });
  });

  test("a limit with room does not hold the work back until its hour ends", async () => {
    const first = inMinutes(10);
    await store("rest", { used: 3_000, resetAt: first });
    await store("graphql", { used: 100, resetAt: inMinutes(50) });

    expect(await readLimits()).toMatchObject({ resumesAt: first.toISOString() });
  });

  test("a pause that GitHub asked for says nothing about the cap", async () => {
    await store("rest", { used: 100, blockedUntil: inMinutes(5) });

    expect(await readLimits()).toMatchObject({ state: "normal", resumesAt: null });
  });

  test.each([inMinutes(-1), null])("an hour that has ended leaves all (%s)", async (resetAt) => {
    await store("rest", { used: 2_500, resetAt });

    const data = (await readLimits()) as { limits: { resetAt: string }[] };

    expect(data).toMatchObject({ state: "normal", tighter: { used: 0, share: 0 } });
    const left = Date.parse(present(data.limits[0]).resetAt) - Date.now();
    expect(Math.abs(left - HOUR)).toBeLessThan(MINUTE);
  });

  test("a limit of 0 has no room", async () => {
    await store("rest", { limit: 0, used: 0 });

    expect(await readLimits()).toMatchObject({ state: "paused", tighter: { limit: 0, share: 1 } });
  });

  test("without a reading the budget is unavailable", async () => {
    expect(await readLimits()).toEqual({
      ...{ state: "unavailable", tighter: null, limits: [], resumesAt: null },
    });
  });
});

test("a database without the row of the instance gives 500", async () => {
  await database.owner.delete(instanceState);

  await refuse(await get(SETTINGS), "GET", 500, "internal_error");
  const expected = { method: "GET", path: LIMITS, status: 500 };
  await expectContractResponse(await get(LIMITS), expected);
});

describe("the guards", () => {
  test("nobody else reads or changes anything", async () => {
    const stranger = { ...SAME_ORIGIN, ...newClient() };

    await refuse(await get(SETTINGS, stranger), "GET", 401, "unauthenticated");
    await refuse(
      await patch({ syncIntervalMinutes: 5 }, stranger),
      "PATCH",
      401,
      "unauthenticated",
    );
    await expectContractResponse(await get(LIMITS, stranger), {
      ...{ method: "GET", path: LIMITS, status: 401 },
    });

    const foreign = { ...headers(), "Sec-Fetch-Site": "cross-site" };
    await refuse(await patch({ syncIntervalMinutes: 5 }, foreign), "PATCH", 403, "csrf_rejected");
    expect(await storedInterval()).toBe(15);
  });

  test("a session that ends while the body arrives changes nothing", async () => {
    const text = new TextEncoder().encode('{"syncIntervalMinutes":5}');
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
    const request = new Request(new URL(SETTINGS, APP_URL), {
      ...{ method: "PATCH", body, duplex: "half" },
      headers: { ...headers(), "Content-Type": "application/json" },
    });

    await refuse(await settingsRoute.PATCH(request, context), "PATCH", 401, "unauthenticated");

    expect(await storedInterval()).toBe(15);
  });
});

describe("at the same time", () => {
  test("a change that waits for a deletion is refused, and the default interval stays", async () => {
    await db.update(instanceState).set({ syncIntervalMinutes: 10 });

    const { writer, tablesWithRows: left } = await deletionFirst(database, () => change(5));

    const answer = writer.status === "fulfilled" ? writer.value : undefined;
    await refuse(present(answer), "PATCH", 401, "unauthenticated");
    expect(await storedInterval()).toBe(15);
    expect(left).toEqual([]);
  });

  test("a deletion and a new setup after the last check of the session refuse the change", async () => {
    // The first check is that of the kit.
    afterCheck.mockResolvedValueOnce().mockImplementationOnce(async () => {
      await deleteWithLock(db, deleteEverything);
      await db.update(instanceState).set({ status: "active" });
    });

    await refuse(await change(5), "PATCH", 401, "unauthenticated");

    expect(await storedInterval()).toBe(15);
  });

  test("a change that has the lock first is undone by the deletion", async () => {
    await insertApp(database, { nextSyncAt: inMinutes(12) });

    const { writer, tablesWithRows: left } = await writerFirst(database, apps, () => change(5));

    expect(writer).toMatchObject({ status: "fulfilled", value: { status: 200 } });
    expect(await storedInterval()).toBe(15);
    expect(left).toEqual([]);
  });

  test("a tick, a result of a sync and a change of the interval that touch the same apps end without a deadlock, also during a deletion", async () => {
    await db.insert(githubConnection).values({ installationId: 1, status: "connected" });
    // Only scheduled tokens are left, so the tick moves the due times of the apps that failed.
    const resetAt = inMinutes(60);
    await db
      .insert(rateLimitState)
      .values({ resource: "rest", limit: 5_000, used: 2_350, resetAt });
    const ids: string[] = [];
    for (let left = 20; left > 0; left--) ids.push(await insertApp(database));
    const { jobs } = await start(database, "web");
    const { run } = tick({
      ...{ database: db, jobs, ticks: { finished: () => {} } },
    } as unknown as WorkerContext);
    const { signal } = new AbortController();
    const runTick = async () => run(null, { jobId: "", signal, write: writeWithLock });
    const { recordResult } = createResultWriter(lockApp);
    const round = async (minutes: number) => {
      await db.update(apps).set({ nextSyncAt: inMinutes(-0.1), consecutiveFailures: 1 });
      const starts = await Promise.all(ids.map((id) => readSyncStart(db, id)));
      const failure = { kind: "failed", isAppFailure: true, code: "github_error" } as const;
      return [
        () => runTick(),
        () => change(minutes),
        ...starts.map((from) => () => recordResult(db, present(from), failure)),
        () => runTick(),
        () => change(15),
      ];
    };

    for (const minutes of [5, 10, 5, 10, 5]) {
      const ends = await Promise.allSettled((await round(minutes)).map((work) => work()));
      expect(ends.filter(({ status }) => status === "rejected")).toEqual([]);
      const answers = ends.flatMap((end) => (end.status === "fulfilled" ? [end.value] : []));
      const statuses = answers.filter((one) => one instanceof Response).map(({ status }) => status);
      expect(statuses).toEqual([200, 200]);
    }

    const last = (await round(5)).map((work) => work());
    const deletion = deleteWithLock(db, deleteEverything);
    const ends = await Promise.allSettled([...last, deletion]);
    expect(ends.filter(({ status }) => status === "rejected")).toEqual([]);
    const statuses = ends
      .flatMap((end) => (end.status === "fulfilled" ? [end.value] : []))
      .filter((one) => one instanceof Response)
      .map(({ status }) => status);
    for (const status of statuses) expect([200, 401]).toContain(status);
    expect(await tablesWithRows(database.owner)).toEqual([]);
    expect(await storedInterval()).toBe(15);
  });
});
