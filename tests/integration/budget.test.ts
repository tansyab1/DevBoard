import { eq } from "drizzle-orm";
import { setTimeout as sleep } from "node:timers/promises";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { instanceState, rateLimitState, syncPauses, usageEvents } from "@/platform/db/schema";
import { createBreaker } from "@/platform/github/breaker";
import { createBudget } from "@/platform/github/budget";
import {
  createGateway,
  GatewayError,
  isOutageFailure,
  type GithubRequest,
  type Outcome,
  type PauseRecorder,
  type Purpose,
  type Repository,
  type RequestInfo,
  type Reservation,
} from "@/platform/github/gateway";
import { createOutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { deletionFirst, writerFirst } from "../support/deletion-race";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { present } from "./support/schema";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const LIMIT = 5_000;
const CAP = LIMIT / 2;
const FULL_BUCKET = 60;

const postgres = setupPostgres();
let database: TestDatabase;
/** How far the test has moved the time. */
let passed: number;
/** Set while the time stands still. Then every wait ends only when the test moves it. */
let frozenAt: number | undefined;
let waits: readonly { readonly due: number; readonly resolve: () => void }[];
let pauses: {
  [K in keyof PauseRecorder]: ReturnType<typeof vi.fn<PauseRecorder[K]>>;
};
let onResume: ReturnType<typeof vi.fn<() => void>>;

const now = () => (frozenAt ?? Date.now()) + passed;
const clock = {
  now,
  /** Short waits are real. Longer ones end when the test moves the time. */
  wait: (ms: number, signal?: AbortSignal): Promise<void> =>
    ms <= SECOND && frozenAt === undefined
      ? sleep(ms, undefined, { signal })
      : new Promise((resolve, reject) => {
          const entry = { due: now() + ms, resolve };
          waits = [...waits, entry];
          signal?.addEventListener("abort", () => {
            waits = waits.filter((other) => other !== entry);
            reject(signal.reason as Error);
          });
        }),
};
const pass = (ms: number) => {
  passed += ms;
  const ready = waits.filter(({ due }) => due <= now());
  waits = waits.filter(({ due }) => due > now());
  for (const { resolve } of ready) resolve();
};

const options = () => ({
  database: database.app,
  clock,
  random: () => 0,
  log: createLogger(() => {}),
  onResume,
  pauses,
});
/** Of a process that has just started. */
const newBudget = () => createBudget(options());
const request = (purpose: Purpose = "manual", resource: "rest" | "graphql" = "rest") =>
  ({ purpose, resource, cost: 1, repository: undefined }) satisfies RequestInfo;

const granted = (reservation: Reservation) => {
  if (!reservation.isGranted) throw new Error(`refused: ${reservation.reason}`);
  return reservation;
};
const grants = (reservations: readonly Reservation[]) =>
  reservations.filter(({ isGranted }) => isGranted).length;
const answer = (more: Partial<Extract<Outcome, { isSent: true }>> = {}): Outcome => ({
  isSent: true,
  status: 200,
  numbers: null,
  hit: null,
  ...more,
});
const secondary = (retryAt: number | null): Outcome =>
  answer({ status: 403, hit: { kind: "secondary", retryAt } });

type Row = typeof rateLimitState.$inferSelect;
const rowOf = async (resource: Row["resource"] = "rest"): Promise<Row> => {
  const rows = await database.app
    .select()
    .from(rateLimitState)
    .where(eq(rateLimitState.resource, resource));
  return present(rows[0]);
};
const storeRow = (row: Partial<Row>) => {
  const values = {
    limit: LIMIT,
    resetAt: new Date(now() + HOUR),
    scheduledTokens: FULL_BUCKET,
    refilledAt: new Date(now()),
    ...row,
  };
  return database.owner
    .insert(rateLimitState)
    .values({ resource: "rest", ...values })
    .onConflictDoUpdate({ target: rateLimitState.resource, set: values });
};
const storedRows = async () => (await database.app.select().from(rateLimitState)).length;

beforeEach(async () => {
  database = await postgres.createDatabase();
  await database.owner.update(instanceState).set({ status: "active" });
  [passed, frozenAt, waits] = [0, undefined, []];
  onResume = vi.fn<() => void>();
  pauses = {
    started: vi.fn<PauseRecorder["started"]>(() => Promise.resolve()),
    becamePartial: vi.fn<PauseRecorder["becamePartial"]>(() => Promise.resolve()),
    ended: vi.fn<PauseRecorder["ended"]>(() => Promise.resolve()),
  };
});

describe("two processes share one count", () => {
  test("two reservations at the edge: one succeeds", async () => {
    // 60 tokens in the bucket and 300 of the next 10 minutes are kept free.
    const room = CAP - 360;
    for (let round = 0; round < 10; round++) {
      await storeRow({ used: room - 1, resetAt: new Date(now() + 10 * MINUTE) });
      const reservations = await Promise.all([
        newBudget().reserve(request()),
        newBudget().reserve(request()),
      ]);
      expect(grants(reservations)).toBe(1);
      expect((await rowOf()).used).toBe(room);
    }
  });

  test("20 at once for the last 5 tokens of the scheduled sync", async () => {
    // 0.5 tokens are released in a second.
    await storeRow({ scheduledTokens: 5, refilledAt: new Date(now() + MINUTE) });
    const budgets = Array.from({ length: 20 }, newBudget);
    const reservations = await Promise.all(
      budgets.map((budget) => budget.reserve(request("scheduled"))),
    );
    expect(grants(reservations)).toBeGreaterThanOrEqual(5);
    expect(grants(reservations)).toBeLessThanOrEqual(7);
    expect((await rowOf()).used).toBe(grants(reservations));
  });

  test("the first requests of all make one row and are all counted", async () => {
    const reservations = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        newBudget().reserve(request("manual", index % 2 === 0 ? "rest" : "graphql")),
      ),
    );
    expect(grants(reservations)).toBe(10);
    expect(await rowOf("rest")).toMatchObject({ used: 5, limit: LIMIT });
    expect(await rowOf("graphql")).toMatchObject({ used: 5, limit: LIMIT });

    // Answers that come at the same time do not undo each other either.
    await Promise.all(
      reservations.map((reservation) => granted(reservation).settle(answer({ status: 304 }))),
    );
    expect((await rowOf("rest")).used).toBe(0);
    expect((await rowOf("graphql")).used).toBe(0);
  });

  test("a row without the end of its hour starts a new one", async () => {
    await storeRow({ used: CAP, resetAt: null });
    expect((await newBudget().reserve(request())).isGranted).toBe(true);
    const row = await rowOf();
    expect(row.used).toBe(1);
    expect(row.resetAt?.getTime()).toBeGreaterThan(now() + HOUR - MINUTE);
  });
});

describe("what GitHub says", () => {
  test("the larger count is kept", async () => {
    const budget = newBudget();
    const resetAt = new Date(Math.floor(now() / SECOND) * SECOND + 30 * MINUTE);
    const numbers = (used: number) => ({
      numbers: { limit: 12_500, used, remaining: 0, resetAt: resetAt.getTime() },
    });
    await granted(await budget.reserve(request())).settle(answer(numbers(900)));
    expect(await rowOf()).toMatchObject({ used: 900, limit: 12_500, resetAt });
    await granted(await budget.reserve(request())).settle(answer(numbers(2)));
    expect((await rowOf()).used).toBe(901);
  });

  test("retry-after survives a restart", async () => {
    const retryAt = now() + 120 * SECOND;
    await granted(await newBudget().reserve(request())).settle(secondary(retryAt));
    expect((await rowOf()).blockedUntil).toEqual(new Date(retryAt));

    const restarted = newBudget();
    const refusal = { isGranted: false, reason: "rate_limit", expectedAt: new Date(retryAt) };
    expect(await restarted.reserve(request("scheduled"))).toEqual(refusal);
    // GitHub wants no request at all.
    expect(await newBudget().reserve(request("manual", "graphql"))).toEqual(refusal);

    pass(120 * SECOND);
    await vi.waitFor(() => expect(onResume).toHaveBeenCalled());
    expect((await restarted.reserve(request())).isGranted).toBe(true);
  });

  test("a secondary limit stores one rate_limit_hit with resource and kind", async () => {
    const budget = newBudget();
    const both = [
      granted(await budget.reserve(request("manual", "graphql"))),
      granted(await budget.reserve(request("manual", "graphql"))),
    ];
    await Promise.all(both.map(({ settle }) => settle(secondary(null))));
    expect(await database.app.select().from(usageEvents)).toMatchObject([
      { event: "rate_limit_hit", fields: { resource: "graphql", kind: "secondary" } },
    ]);
  });

  test("a retryAt in the past stores no pause that ends before it starts", async () => {
    const budget = newBudget();
    const reservation = granted(await budget.reserve(request()));
    const before = now();
    await reservation.settle(secondary(before - 5 * MINUTE));

    const { blockedUntil } = await rowOf();
    expect(present(blockedUntil).getTime()).toBeGreaterThanOrEqual(before + MINUTE);
    expect(present(blockedUntil).getTime()).toBeLessThan(before + MINUTE + 10 * SECOND);
    expect(await budget.reserve(request())).toMatchObject({ reason: "rate_limit" });

    pass(MINUTE);
    await vi.waitFor(() => expect(pauses.ended).toHaveBeenCalled());
    const [[, startedAt]] = pauses.started.mock.calls as [[string, Date]];
    const [[, endedAt]] = pauses.ended.mock.calls as [[string, Date]];
    expect(endedAt).toEqual(blockedUntil);
    expect(endedAt.getTime()).toBeGreaterThan(startedAt.getTime());
    // The database takes them.
    await database.app.insert(syncPauses).values({ kind: "rate_limit", startedAt, endedAt });
  });

  test("DevBoard's own budget is not a pause", async () => {
    await storeRow({ used: CAP });
    const refusal = await newBudget().reserve(request());
    expect(refusal).toMatchObject({ isGranted: false, reason: "budget" });
    expect(pauses.started).not.toHaveBeenCalled();
    expect((await rowOf()).blockedUntil).toBeNull();
    expect(await database.app.select().from(usageEvents)).toEqual([]);
  });
});

describe("a request for a token", () => {
  test("does not leave during a pause from before a restart, also one of the other limit", async () => {
    const retryAt = now() + 120 * SECOND;
    await granted(await newBudget().reserve(request("manual", "graphql"))).settle(
      secondary(retryAt),
    );
    const refusal = { isGranted: false, reason: "rate_limit", expectedAt: new Date(retryAt) };
    const restarted = newBudget();
    expect(await restarted.admitToken?.()).toEqual(refusal);
    pass(120 * SECOND);
    await vi.waitFor(() => expect(onResume).toHaveBeenCalled());
    expect(await restarted.admitToken?.()).toMatchObject({ isGranted: true });
  });

  test("that meets a limit stores a pause and one event, and counts nothing", async () => {
    const admission = await newBudget().admitToken?.();
    if (!admission?.isGranted) throw new Error("refused");
    await admission.hitLimit({ kind: "secondary", retryAt: null });
    const row = await rowOf();
    expect(row.used).toBe(0);
    expect(present(row.blockedUntil).getTime()).toBeGreaterThan(now() + 50 * SECOND);
    expect(await database.app.select().from(usageEvents)).toMatchObject([
      { event: "rate_limit_hit", fields: { resource: "rest", kind: "secondary" } },
    ]);
    expect(await newBudget().reserve(request("probe"))).toMatchObject({ reason: "rate_limit" });
  });
});

test("a stored pause is not longer after the clock was set back", async () => {
  frozenAt = Date.now();
  await granted(await newBudget().reserve(request())).settle(secondary(now() + MINUTE));
  passed -= 3 * HOUR;
  const until = new Date(now() + MINUTE);
  expect(await newBudget().reserve(request())).toMatchObject({ expectedAt: until });
  // The row has the time of the new clock now.
  expect((await rowOf()).blockedUntil).toEqual(until);
});

test("a reservation that waits ends when its signal is aborted, and gives back what it took", async () => {
  frozenAt = Date.now();
  await storeRow({});
  const budget = newBudget();
  const controller = new AbortController();
  const reason = new Error("given up");
  await budget.reserve(request("scheduled"));
  const waiting = Array.from({ length: 3 }, () =>
    budget.reserve(request("scheduled"), controller.signal),
  );
  const taken = { used: 4, scheduledTokens: FULL_BUCKET - 4 };
  await vi.waitFor(async () => expect(await rowOf()).toMatchObject(taken));

  controller.abort(reason);

  const ends = await Promise.allSettled(waiting);
  expect(ends).toEqual(Array.from({ length: 3 }, () => ({ status: "rejected", reason })));
  expect(await rowOf()).toMatchObject({ used: 1, scheduledTokens: FULL_BUCKET - 1 });
});

describe("during Delete all data", () => {
  test("a reservation that waits for a deletion writes no row", async () => {
    const budget = newBudget();
    const result = await deletionFirst(database, () => budget.reserve(request("scheduled")));
    expect(result).toEqual({
      writer: { status: "fulfilled", value: { isGranted: false, reason: "budget" } },
      tablesWithRows: [],
    });
  });

  test("a reservation that has the lock first: its row is deleted too, and does not return", async () => {
    const budget = newBudget();
    const { writer, tablesWithRows } = await writerFirst(database, rateLimitState, () =>
      budget.reserve(request()),
    );
    expect(tablesWithRows).toEqual([]);
    if (writer.status === "rejected") throw writer.reason;
    // Its answer comes after the owner has signed in again.
    await database.owner.update(instanceState).set({ status: "onboarding" });
    await granted(writer.value).settle(answer());
    expect(await storedRows()).toBe(0);
  });

  test("the pause goes on, and the next row has it", async () => {
    const budget = newBudget();
    const reservation = granted(await budget.reserve(request()));
    await deletionFirst(database, () => reservation.settle(secondary(now() + 10 * MINUTE)));
    expect(await storedRows()).toBe(0);
    expect(await database.app.select().from(usageEvents)).toEqual([]);
    expect(await budget.reserve(request("revoke"))).toMatchObject({ reason: "rate_limit" });
  });

  test("the token can still be given back, and nothing is stored", async () => {
    const budget = newBudget();
    await deletionFirst(database, () => budget.reserve(request()));
    const revocation = granted(await budget.reserve(request("revoke")));
    await revocation.settle(answer({ status: 204 }));
    expect(await storedRows()).toBe(0);
  });
});

describe("with the real breaker, during an outage", () => {
  const BREAKER_PAUSE = 30 * SECOND;

  async function withOutage(work: (context: OutageContext) => Promise<void>) {
    const fake = await startFakeGithub();
    try {
      await work(outage(fake));
    } finally {
      await fake.close();
    }
  }
  type OutageContext = ReturnType<typeof outage>;

  function outage(fake: FakeGithub) {
    const { accounts, repositories } = fake.control.state();
    const apps = repositories.slice(0, 3).map(({ ownerId, name }, index) => ({
      appId: `app-${index}`,
      owner: present(accounts.find(({ id }) => id === ownerId)).login,
      name,
      visibility: "visible" as const,
      lastSyncedAt: new Date(),
      consecutiveFailures: 0,
    }));
    const token = fake.installationToken();
    const gateway = createGateway(
      {
        ...options(),
        config: { githubApiUrl: fake.urls.api },
        fetch: createOutboundFetch({
          environment: "test",
          githubApiUrl: fake.urls.api,
          githubWebUrl: fake.urls.web,
        }),
        tokens: { get: () => Promise.resolve(token), drop: () => Promise.resolve([]) },
      },
      {
        createPauseRecorder: () => pauses,
        createBudget,
        createBreaker,
        // As T-153 has to build it: a request that may not leave says nothing about GitHub.
        createProbe: ({ send }) => {
          const ask = async (question: GithubRequest) => {
            try {
              await send(question);
              return true;
            } catch (error) {
              if (error instanceof GatewayError && error.code === "no_budget") throw error;
              return !isOutageFailure(error);
            }
          };
          return {
            apps: () => Promise.resolve(apps),
            ask: (question, repository = question.repository) =>
              ask({ ...question, ...(repository && { repository }) }),
            askRateLimit: () => ask(readOf("GET /rate_limit")),
          };
        },
      },
    );
    const sync = () =>
      gateway.rest({ ...readOf("GET /repos/{owner}/{repo}"), repository: present(apps[0]) }).then(
        () => "done",
        (error: unknown) => (error instanceof GatewayError ? error.code : error),
      );
    const failed = async () => {
      fake.control.addFault({ match: {}, effect: { type: "answer", status: 502 } });
      expect(await sync()).toBe("github_unavailable");
      // The test has failed, and the next one is planned.
      await vi.waitFor(() => expect(pauses.started).toHaveBeenCalled());
      fake.control.clearFaults();
    };
    return { sync, failed, sent: () => fake.control.requests({}).length };
  }
  const readOf = (route: "GET /rate_limit" | "GET /repos/{owner}/{repo}") => ({
    route,
    purpose: "scheduled" as const,
    schema: z.unknown(),
    mayRetry: false,
    repository: undefined as unknown as Repository,
  });

  test("without room in the shared part, tests use scheduled tokens, and the pause ends", async () => {
    await withOutage(async ({ sync, failed, sent }) => {
      // The scheduled sync may still use 1,500 of what is left below 50%.
      await storeRow({ used: CAP - 1_500 });
      expect((await newBudget().reserve(request("manual"))).isGranted).toBe(false);
      await failed();
      const before = await rowOf();
      const sentBefore = sent();

      pass(BREAKER_PAUSE);
      await vi.waitFor(() => expect(onResume).toHaveBeenCalledTimes(1));

      expect(sent()).toBeGreaterThan(sentBefore);
      const after = await rowOf();
      expect(after.used).toBeGreaterThan(before.used);
      expect(after.used).toBeLessThanOrEqual(CAP);
      // 15 were released meanwhile, and the bucket was not empty.
      expect(after.scheduledTokens).toBeLessThan(FULL_BUCKET);
      expect(await sync()).toBe("done");
    });
  });

  test("with all 50% used, no test can leave until the hour ends", async () => {
    await withOutage(async ({ sync, failed, sent }) => {
      await storeRow({});
      await failed();
      const sentBefore = sent();
      await storeRow({ used: CAP, resetAt: new Date(now() + 10 * MINUTE) });

      for (let round = 0; round < 3; round++) {
        await vi.waitFor(() =>
          expect(waits.some(({ due }) => due <= now() + BREAKER_PAUSE)).toBe(true),
        );
        pass(BREAKER_PAUSE);
      }
      expect(sent()).toBe(sentBefore);
      expect(onResume).not.toHaveBeenCalled();
      expect((await rowOf()).used).toBe(CAP);

      pass(10 * MINUTE);
      // A test has 45 seconds, so it must be over before the time moves again.
      await vi.waitFor(
        () => {
          pass(BREAKER_PAUSE);
          expect(onResume).toHaveBeenCalledTimes(1);
        },
        { interval: SECOND, timeout: 20 * SECOND },
      );
      expect(await sync()).toBe("done");
    });
  });
});
