import { eq, sql } from "drizzle-orm";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Database } from "@/platform/db";
import { deleteWithLock } from "@/platform/db/instance-lock";
import { apps, instanceState, syncPauses, usageEvents } from "@/platform/db/schema";
import { signAppJwt } from "@/platform/github/app-jwt";
import {
  GatewayError,
  type PartOptions,
  type Purpose,
  type RestRequest,
} from "@/platform/github/gateway";
import { createPauseRecorder, createProbe } from "@/platform/github/probe";
import { JOBS } from "@/platform/jobs";
import { createLogger } from "@/platform/logging";
import { deleteEverything, deletionFirst, writerFirst } from "@/tests/support/deletion-race";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import type { WorkerContext } from "@/worker/context";
import {
  CAP,
  FULL_BUCKET,
  HOUR,
  MINUTE,
  SECOND,
  startWorld,
  TEST_EVERY,
  type World,
} from "./support/github";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";
import { runInProcess } from "./support/worker";

const { contexts, watched } = vi.hoisted(() => {
  /** What each handler of the worker got. */
  const contexts: unknown[] = [];
  type Make = (context: unknown) => unknown;
  /** Such a file can also have functions that are no handler and get something else. */
  const isContext = (value: unknown) =>
    typeof value === "object" && value !== null && "jobs" in value;
  /** The real handlers of a file, whose context is kept. */
  const watched = async (load: () => Promise<unknown>) => {
    const file = (await load()) as Readonly<Record<string, Make>>;
    const watch = (make: Make): Make => {
      return (context) => {
        if (isContext(context)) contexts.push(context);
        return make(context);
      };
    };
    return Object.fromEntries(Object.entries(file).map(([name, make]) => [name, watch(make)]));
  };
  return { contexts, watched };
});
vi.mock("@/worker/handlers/tick", (load) => watched(load));
vi.mock("@/worker/handlers/installation-reconcile", (load) => watched(load));
vi.mock("@/worker/handlers/app-sync", (load) => watched(load));
vi.mock("@/worker/handlers/app-enrich", (load) => watched(load));
vi.mock("@/worker/handlers/star-backfill", (load) => watched(load));
vi.mock("@/worker/handlers/daily-snapshot", (load) => watched(load));
vi.mock("@/worker/handlers/maintenance", (load) => watched(load));

const postgres = setupPostgres();
const NOW = Date.parse("2026-12-29T12:00:00Z");
const at = (ms: number) => new Date(NOW + ms);
const SYNC: readonly Purpose[] = ["scheduled", "webhook", "manual", "import"];
let world: World;

beforeEach(async () => {
  world = await startWorld(postgres);
});
afterEach(() => world.close());

/** Without a repository, as `installation-reconcile` sends it. */
const listRequest = (more: Partial<RestRequest> = {}): RestRequest => ({
  route: "GET /installation/repositories",
  purpose: "reconcile",
  schema: z.unknown(),
  mayRetry: false,
  ...more,
});
const endOf = async (request: RestRequest) => {
  const end = await world.send(request);
  return end instanceof GatewayError ? end.code : end;
};
const errorOf = async (request: RestRequest) => {
  const end = await world.send(request);
  if (!(end instanceof GatewayError)) throw new Error("It did not fail");
  return end;
};
const partOptions = (): PartOptions => ({
  database: world.database.app,
  clock: { now: world.now, wait: () => Promise.reject(new Error("no wait")) },
  random: () => 0,
  log: createLogger(() => {}),
  onResume: () => {},
});
const recorder = () => createPauseRecorder(partOptions());
const tokenRequests = () => world.sent("token").length;

describe("the budget", () => {
  test("two jobs at the edge send one request", async () => {
    // 60 tokens in the bucket and 300 of the next 10 minutes are kept free.
    await world.setLimits({ used: CAP - 361, resetAt: new Date(world.now() + 10 * MINUTE) });
    const ends = await Promise.all([0, 1].map((app) => world.sync(app, { purpose: "manual" })));
    expect(ends.toSorted()).toEqual(["done", "no_budget"]);
    expect(world.sent("repository")).toHaveLength(1);
  });

  test("GET /rate_limit leaves with a cost of 0, also without room in the budget", async () => {
    await world.useAll();
    expect(await endOf(listRequest({ route: "GET /rate_limit" }))).toBe("done");
    expect(await endOf(listRequest())).toBe("no_budget");
    expect(world.sent().map(({ kind }) => kind)).toEqual(["token", "rate_limit"]);
  });

  test("an answer to a request with the JWT of the App does not change the numbers of the installation", async () => {
    expect(await world.sync()).toBe("done");
    const { used, limit, resetAt } = await world.limits();
    const credential = await signAppJwt(
      Number(world.fake.credentials.appId),
      world.appKey,
      world.now(),
    );
    const parameters = { installation_id: INSTALLATION_ID };
    const route = "GET /app/installations/{installation_id}";
    expect(await endOf(listRequest({ route, parameters, credential }))).toBe("done");
    const after = await world.limits();
    expect(after).toMatchObject({ limit, resetAt });
    // Only what DevBoard counts itself.
    expect(after.used).toBeLessThanOrEqual(used + 1);
  });

  test("a refused request that does not count for an app still names the expected time", async () => {
    await world.useAll(10 * MINUTE);
    for (const request of [listRequest(), world.read(0, { purpose: "enrich" })]) {
      const error = await errorOf(request);
      expect(error).toMatchObject({ code: "no_budget", isAppFailure: false });
      expect(error.expectedAt?.getTime()).toBeGreaterThan(world.now());
    }
  });
});

describe("the test before a pause", () => {
  test("a failure that the rules call suspicious sends test requests, and the fake receives them", async () => {
    world.fail({ kind: "repository", repository: world.nameOf(0) });
    expect(await world.sync()).toBe("server_error");
    await vi.waitFor(() => expect(world.sent("repository")).toHaveLength(3));
    expect(world.asked().toSorted()).toEqual([0, 1, 2].map(world.nameOf).toSorted());
    expect(await world.pauses()).toEqual([]);
  });

  test("the failing sync waits for the test, and its failure counts only after an answer", async () => {
    world.fail({ repository: world.nameOf(0) });
    const repository = [world.nameOf(1), world.nameOf(2)];
    world.control.addFault({ match: { repository }, effect: { type: "delay", ms: 700 } });
    let hasEnded = false;
    const failing = errorOf(world.read()).finally(() => (hasEnded = true));
    await vi.waitFor(() => expect(world.sent("repository")).toHaveLength(3));
    expect(hasEnded).toBe(false);
    await expect(failing).resolves.toMatchObject({ code: "server_error", isAppFailure: true });
  });

  test("a failed background read sends no test", async () => {
    world.fail({ kind: "repository" });
    for (const purpose of ["enrich", "star_history"] as const) {
      await expect(errorOf(world.read(0, { purpose }))).resolves.toMatchObject({
        code: "server_error",
        isAppFailure: false,
      });
    }
    expect(world.sent("repository")).toHaveLength(2);
    expect(await world.sync(1, { purpose: "enrich" })).toBe("server_error");
    expect(await world.pauses()).toEqual([]);
  });

  test("a test request has the purpose probe, is sent once, and carries no validator of the app that failed", async () => {
    const first = await world.connection.gateway.rest(world.read());
    const { validator } = first as Extract<typeof first, { isChanged: true }>;
    world.fail({});
    world.asked();
    expect(await world.sync(0, { validator, mayRetry: true })).toBe("github_unavailable");

    const conditional = world.sent("repository").map((request) => request.isConditional);
    expect(conditional).toEqual([true, true, true, false, false]);
    expect(new Set(world.asked()).size).toBe(3);
    const purposes = world.lines
      .filter(({ route, status }) => route === "GET /repos/{owner}/{repo}" && status === 502)
      .map(({ purpose }) => purpose);
    expect(purposes).toEqual(["scheduled", "scheduled", "scheduled", "probe", "probe"]);
  });

  test.each([401, 403, 404, 422])(
    "any answer of GitHub to a test request counts as an answer, also a token request that is refused with a status (%i)",
    async (status) => {
      world.fail({ repository: [world.nameOf(1), world.nameOf(2)] }, status);
      world.fail({ repository: world.nameOf(0) });
      expect(await world.sync()).toBe("server_error");

      world.control.clearFaults();
      await world.open();
      await world.connection.tokens.drop();
      world.control.clearFaults();
      world.fail({ kind: "token" }, status);
      await world.lastTest();
    },
  );

  test("an outage of the token request counts as no answer, and the breaker opens", async () => {
    world.fail({ kind: "token" });
    expect(await world.sync()).toBe("github_unavailable");
    await world.isWaiting();
    await vi.waitFor(async () => expect(await world.pauses()).toMatchObject([{ kind: "outage" }]));
    expect(world.sent("repository")).toEqual([]);
  });

  test("a test request fails only if the budget has no room, GitHub has asked for a pause or the database is out, never because of one app", async () => {
    // The last token of the scheduled sync pays for the sync, and none is left for the test.
    await world.setLimits({ used: CAP - 1, scheduledTokens: 1 });
    world.fail({ repository: world.nameOf(0) });
    expect(await errorOf(world.read())).toMatchObject({ code: "not_tested", isAppFailure: false });

    // Both happen while the sync has failed and its test still waits for the list of the apps.
    const testWhile = async (
      work: (transaction: Pick<Database, "execute">) => Promise<unknown>,
    ) => {
      await world.setLimits({ used: 0 });
      const failing = await world.database.owner.transaction(async (transaction) => {
        await transaction.execute(sql`lock table apps in access exclusive mode`);
        const running = errorOf(world.read());
        await vi.waitFor(() => expect(world.waits()).toHaveLength(1), 10 * SECOND);
        await work(transaction);
        return { end: running };
      });
      return failing.end;
    };
    const notTested = { code: "not_tested", isAppFailure: false };
    const whileOut = testWhile((transaction) =>
      transaction.execute(sql`alter table rate_limit_state rename to elsewhere`),
    );
    expect(await whileOut).toMatchObject(notTested);
    await world.database.owner.execute(sql`alter table elsewhere rename to rate_limit_state`);

    const limitOf = (name: string) =>
      world.control.addFault({
        match: { repository: name },
        effect: { type: "answer", status: 429, headers: { "retry-after": "600" } },
      });
    limitOf(world.nameOf(1));
    const whilePaused = testWhile(async () => {
      expect(await world.sync(1, { purpose: "enrich" })).toBe("rate_limited");
    });
    expect(await whilePaused).toMatchObject(notTested);
    await vi.waitFor(async () =>
      expect((await world.pauses()).map(({ kind }) => kind)).toEqual(["rate_limit"]),
    );
  });

  test("an answer to a test request that asks for a pause is an answer all the same", async () => {
    world.fail({ repository: world.nameOf(0) });
    const hit = { status: 429, headers: { "retry-after": "600" } };
    const match = { repository: [world.nameOf(1), world.nameOf(2)] };
    world.control.addFault({ match, effect: { type: "answer", ...hit } });
    // The refusal itself is an answer. What GitHub has asked for stops the next test.
    expect(await world.sync()).toBe("server_error");
    expect(await world.sync(1)).toBe("rate_limited");
  });

  describe("two healthy apps beside one that is failing already, and only GET /rate_limit answers", () => {
    beforeEach(async () => {
      await world.database.owner
        .update(apps)
        .set({ consecutiveFailures: 1 })
        .where(eq(apps.id, present(world.apps[0]).id));
    });

    test("no pause begins, and each failure counts for its app", async () => {
      world.fail({ kind: "repository" });
      for (const app of [0, 1, 2]) {
        const error = await errorOf(world.read(app));
        expect(error).toMatchObject({ code: "server_error", isAppFailure: true });
      }
      expect(await world.pauses()).toEqual([]);
    });

    test("a pause that an outage has opened ends", async () => {
      await world.open();
      world.control.clearFaults();
      world.fail({ kind: "repository" });
      await world.lastTest();
      expect(world.sent().map(({ kind }) => kind)).toContain("rate_limit");
      await vi.waitFor(() => expect(world.jobs.send).toHaveBeenCalledTimes(1));
    });
  });

  test("one app whose request cannot be sent does not keep the others from showing an outage", async () => {
    await world.database.owner
      .update(apps)
      .set({ name: ".." })
      .where(eq(apps.id, present(world.apps[1]).id));
    world.fail({ kind: "repository" });
    expect(await world.sync()).toBe("github_unavailable");
    await world.isWaiting();
  });

  test.each([
    // It also stops the question for a pause, which comes before the token.
    ["a token", sql`lock table rate_limit_state in access exclusive mode`],
    ["the budget", sql`lock table rate_limit_state in exclusive mode`],
  ])(
    "a test request that is given up after 45 seconds is cancelled (while it waits for %s)",
    async (part, lock) => {
      const { owner } = world.database;
      await world.connection.tokens.get();
      world.fail({ repository: world.nameOf(0) });
      const isAsking = (count: number) =>
        vi.waitFor(() => expect(world.waits()).toHaveLength(count), 10 * SECOND);
      let failing: Promise<unknown> = Promise.resolve();
      await owner.transaction(async (limits) => {
        await owner.transaction(async (list) => {
          await list.execute(sql`lock table apps in access exclusive mode`);
          failing = world.sync();
          await isAsking(1);
          if (part === "a token") await world.connection.tokens.drop();
          await limits.execute(lock);
        });
        // Two test requests, each with its own limit and that of the breaker.
        await isAsking(4);
        await vi.waitFor(async () => {
          const waiting = await owner.execute(sql`select 1 from pg_locks where not granted`);
          expect(waiting.rows).toHaveLength(2);
        }, 10 * SECOND);
        world.control.clearRequests();
        world.pass(45 * SECOND);
        expect(await failing).toBe("not_tested");
      });
      // The database answers again, and still nothing leaves.
      await sleep(SECOND);
      expect(world.sent()).toEqual([]);
      expect(await world.sync(1)).toBe("done");
    },
  );

  test("a test request that got no answer in time is one without an answer, and is cancelled", async () => {
    world.fail({ repository: world.nameOf(0) });
    const repository = [world.nameOf(1), world.nameOf(2)];
    world.control.addFault({ match: { repository }, effect: { type: "hang" } });
    const failing = world.sync();
    await vi.waitFor(() => expect(world.sent("repository")).toHaveLength(3));
    world.signals.length = 0;
    world.pass(44 * SECOND);
    expect(await failing).toBe("github_unavailable");
  });
});

describe("while the breaker is open", () => {
  test("an open breaker lets no sync request out and writes one row", async () => {
    world.fail({ kind: "repository" });
    const ends = await Promise.all([world.sync(0), world.sync(1)]);
    expect(ends).toEqual(["github_unavailable", "github_unavailable"]);
    await world.isWaiting();
    world.asked();
    for (const purpose of SYNC) {
      expect(await world.sync(0, { purpose })).toBe("github_unavailable");
    }
    expect(world.sent()).toEqual([]);
    await vi.waitFor(async () =>
      expect(await world.pauses()).toMatchObject([{ kind: "outage_partial", endedAt: null }]),
    );
  });

  test("tests repeat every 30 seconds and the first answer starts the tick", async () => {
    await world.open();
    world.pass(TEST_EVERY - SECOND);
    expect(world.sent()).toEqual([]);
    world.pass(SECOND);
    await vi.waitFor(() => expect(world.sent("repository")).toHaveLength(3));
    await world.isWaiting();
    expect(world.jobs.send).not.toHaveBeenCalled();

    world.control.clearFaults();
    await world.lastTest();
    await vi.waitFor(() => expect(world.jobs.send).toHaveBeenCalledTimes(1));
    expect(world.jobs.send.mock.calls[0]?.slice(1)).toEqual([JOBS.scheduleTick, null]);
    expect(await world.sync()).toBe("done");
  });

  test("test requests use the shared budget, then scheduled tokens", async () => {
    await world.open();
    await world.setLimits({ used: 0 });
    await world.nextTest();
    expect((await world.limits()).scheduledTokens).toBe(FULL_BUCKET);

    await world.setLimits({ used: CAP - 100 });
    await world.nextTest();
    expect((await world.limits()).scheduledTokens).toBeLessThan(FULL_BUCKET);
    expect(world.sent("repository")).toHaveLength(6);
  });

  test("the repeated test asks new apps", async () => {
    await world.close();
    world = await startWorld(postgres, 12);
    await world.open();
    const rounds: (string | null)[][] = [];
    for (let round = 0; round < 4; round++) {
      await world.nextTest();
      rounds.push(world.asked());
    }
    expect(rounds.map((names) => new Set(names).size)).toEqual([5, 5, 5, 5]);
    expect(new Set(rounds.flat()).size).toBeGreaterThan(5);
  });

  test("while the breaker is open a token request for a test leaves, and one for a sync does not", async () => {
    await world.open();
    await world.connection.tokens.drop();
    const before = tokenRequests();
    for (const purpose of SYNC) await world.sync(1, { purpose });
    expect(tokenRequests()).toBe(before);
    await world.nextTest();
    expect(tokenRequests()).toBeGreaterThan(before);
  });

  test("while the breaker is open a request of installation-reconcile and its token request leave, and during a rate_limit pause they do not", async () => {
    await world.open({ kind: "repository" });
    await world.connection.tokens.drop();
    const before = tokenRequests();
    expect(await endOf(listRequest())).toBe("done");
    expect(tokenRequests()).toBe(before + 1);

    await world.connection.tokens.drop();
    await world.setLimits({ blockedUntil: new Date(world.now() + HOUR) });
    world.asked();
    expect(await endOf(listRequest())).toBe("rate_limited");
    expect(world.sent()).toEqual([]);
  });

  test("a pause ends although the App got too many permissions during it", async () => {
    await world.open();
    await world.setStatus("excess_permissions");
    world.control.clearFaults();
    // Nothing is learned about GitHub, so the pause goes on.
    await world.nextTest();
    expect(await world.pauses()).toMatchObject([{ endedAt: null }]);
    expect(world.sent()).toEqual([]);

    // `installation-reconcile` finds them correct again, with the JWT of the App.
    const { appId } = world.fake.credentials;
    const credential = await signAppJwt(Number(appId), world.appKey, world.now());
    const parameters = { installation_id: INSTALLATION_ID };
    const route = "GET /app/installations/{installation_id}";
    expect(await endOf(listRequest({ route, parameters, credential }))).toBe("done");
    await world.setStatus("connected");
    await world.lastTest();
  });

  test("a pause of a token request ends with an answer to a token request, not with one of rate_limit", async () => {
    world.fail({ kind: "token" });
    expect(await endOf(listRequest())).toBe("github_unavailable");
    // GET /rate_limit works, but nothing can ask for it, and it would prove nothing about tokens.
    await world.nextTest();
    expect(world.sent().map(({ kind }) => kind)).not.toContain("rate_limit");
    expect(await world.pauses()).toMatchObject([{ endedAt: null }]);

    world.control.clearFaults();
    world.fail({ kind: "rate_limit" });
    await world.lastTest();
  });

  test("with all 50% used the test waits for the hour of GitHub, and then ends the pause", async () => {
    await world.open();
    await world.useAll(2 * MINUTE);
    world.control.clearFaults();
    for (let round = 0; round < 3; round++) await world.nextTest();
    expect(world.sent("repository")).toEqual([]);
    expect(await world.pauses()).toMatchObject([{ endedAt: null }]);
    await world.lastTest();
    expect(world.sent("repository")).not.toEqual([]);
  });

  test("after a restart the breaker starts closed", async () => {
    await world.open();
    await world.restart();
    world.control.clearFaults();
    expect(await world.sync()).toBe("done");
  });

  test("an open breaker does not hold up the stop of the connection", async () => {
    await world.open();
    const startedAt = performance.now();
    await world.connection.stop();
    await world.hasEnded();
    expect(performance.now() - startedAt).toBeLessThan(5 * SECOND);
    expect(world.waits()).toEqual([]);
    expect(world.jobs.send).not.toHaveBeenCalled();
  });
});

describe("the limits of GitHub", () => {
  test("retry-after 600 writes one rate_limit row and nothing leaves", async () => {
    const headers = { "retry-after": "600" };
    world.control.addFault({ match: {}, effect: { type: "answer", status: 429, headers } });
    const credential = world.fake.installationToken();
    const error = await errorOf(world.read(0, { credential }));
    expect(error.code).toBe("rate_limited");
    const wait = (error.expectedAt?.getTime() ?? 0) - world.now();
    expect(Math.abs(wait - 600 * SECOND)).toBeLessThan(5 * SECOND);

    world.control.clearFaults();
    world.asked();
    for (const purpose of [...SYNC, "enrich", "reconcile", "probe", "revoke"] as const) {
      expect(await world.sync(0, { purpose })).toBe("rate_limited");
    }
    expect(world.sent()).toEqual([]);
    const open = [{ kind: "rate_limit", endedAt: null }];
    await vi.waitFor(async () => expect(await world.pauses()).toMatchObject(open));

    world.pass(601 * SECOND);
    await world.hasEnded();
    await vi.waitFor(() => expect(world.jobs.send).toHaveBeenCalledTimes(1));
    expect(await world.sync()).toBe("done");
  });

  test("a token request and a repository list use the same budget and breaker", async () => {
    await world.useAll();
    expect(await endOf(listRequest())).toBe("no_budget");
    await world.connection.tokens.drop();
    await world.setLimits({ used: 0 });

    world.fail({ kind: ["token", "repository_list"] });
    world.asked();
    expect(await endOf(listRequest())).toBe("github_unavailable");
    // The request, its test, and the question for the kind of the pause.
    await world.isWaiting();
    await vi.waitFor(() => expect(tokenRequests()).toBe(3));
    world.control.clearFaults();
    expect(await world.sync()).toBe("github_unavailable");
    expect(world.sent("repository")).toEqual([]);

    await world.lastTest();
    world.fail({ kind: "repository_list" });
    world.asked();
    expect(await endOf(listRequest())).toBe("github_unavailable");
    expect(world.sent("repository_list")).toHaveLength(2);
    expect(await world.sync()).toBe("github_unavailable");
  });

  test("a secondary limit reaches the usage event", async () => {
    const body = { message: "You have exceeded a secondary rate limit." };
    const headers = { "retry-after": "60" };
    const effect = { type: "answer", status: 403, headers, body } as const;
    world.control.addFault({ match: { kind: "repository" }, effect });
    expect(await world.sync()).toBe("rate_limited");
    const events = await world.database.app.select().from(usageEvents);
    expect(events).toMatchObject([
      { event: "rate_limit_hit", fields: { resource: "rest", kind: "secondary" } },
    ]);
  });

  test.each([
    [429, {}],
    [403, { message: "You have exceeded a secondary rate limit." }],
  ])(
    "a 429 or a 403 for a limit to a token request reaches the budget with its time (%i)",
    async (status, body) => {
      const headers = { "retry-after": "300" };
      const effect = { type: "answer", status, headers, body } as const;
      world.control.addFault({ match: { kind: "token" }, effect });
      expect(await world.sync()).toBe("rate_limited");
      const { blockedUntil } = await world.limits();
      const wait = present(blockedUntil).getTime() - world.now();
      expect(Math.abs(wait - 300 * SECOND)).toBeLessThan(5 * SECOND);
      const open = [{ kind: "rate_limit", endedAt: null }];
      await vi.waitFor(async () => expect(await world.pauses()).toMatchObject(open));

      world.control.clearFaults();
      expect(await world.sync()).toBe("rate_limited");
      expect(tokenRequests()).toBe(1);
    },
  );

  test("requests and the 304 ratio reach the metrics", async () => {
    const { registry } = world.metrics;
    const answer = await world.connection.gateway.rest(world.read());
    const { validator } = answer as Extract<typeof answer, { isChanged: true }>;
    for (let count = 0; count < 2; count++) await world.sync(0, { validator });
    world.control.addFault({ match: { kind: "repository" }, effect: { type: "disconnect" } });
    await world.sync(0, { purpose: "enrich" });

    const values = (await registry.getMetricsAsJSON()).flatMap((metric) =>
      metric.values.map(({ value, labels }) => [metric.name, Object.values(labels).join(), value]),
    );
    const named = (part: string) =>
      Object.fromEntries(
        values.filter(([name]) => name === part).map(([, label, value]) => [label, value]),
      ) as Record<string, number>;
    // One for the token, one with data, two that say that nothing has changed, and one without an answer.
    expect(named("github_requests_total")).toMatchObject({ "2xx": 2, "3xx": 2, none: 1 });
    expect(Object.values(named("github_not_modified_ratio"))).toEqual([0.5]);
  });
});

describe("the rows of the pauses", () => {
  const rows = async () =>
    (await world.pauses()).map(({ kind, startedAt, endedAt }) => [kind, startedAt, endedAt]);

  test("a repeated started adds no second open outage row", async () => {
    const pauses = recorder();
    await pauses.started("outage", at(0));
    await pauses.started("outage", at(0));
    await pauses.becamePartial();
    await pauses.started("outage", at(0));
    expect(await rows()).toEqual([["outage_partial", at(0), null]]);

    await pauses.started("rate_limit", at(SECOND));
    await pauses.started("rate_limit", at(SECOND));
    await pauses.ended("outage", at(MINUTE));
    await pauses.started("outage", at(2 * MINUTE));
    expect(await rows()).toEqual([
      ["outage_partial", at(0), at(MINUTE)],
      ["rate_limit", at(SECOND), null],
      ["outage", at(2 * MINUTE), null],
    ]);
  });

  test("a repeated becamePartial or ended changes nothing", async () => {
    const pauses = recorder();
    await pauses.becamePartial();
    await pauses.ended("outage", at(0));
    expect(await rows()).toEqual([]);

    await pauses.started("rate_limit", at(0));
    await pauses.started("outage", at(0));
    for (let count = 0; count < 2; count++) await pauses.becamePartial();
    await pauses.ended("outage", at(MINUTE));
    await pauses.ended("outage", at(HOUR));
    await pauses.becamePartial();
    await pauses.ended("rate_limit", at(2 * MINUTE));
    await pauses.ended("rate_limit", at(HOUR));
    expect((await rows()).toSorted()).toEqual([
      ["outage_partial", at(0), at(MINUTE)],
      ["rate_limit", at(0), at(2 * MINUTE)],
    ]);
  });

  test("a pause whose end comes before its start, because the clock was set back, ends at its start", async () => {
    const pauses = recorder();
    await pauses.started("outage", at(MINUTE));
    await pauses.ended("outage", at(0));
    expect(await rows()).toEqual([["outage", at(MINUTE), at(MINUTE)]]);
  });

  test("a pause that waits for a deletion is not recorded", async () => {
    const waiting = await deletionFirst(world.database, () => recorder().started("outage", at(0)));
    expect(waiting.writer.status).toBe("fulfilled");
    expect(waiting.tablesWithRows).toEqual([]);

    const active = { status: "active" } as const;
    await world.database.owner.update(instanceState).set(active);
    const first = await writerFirst(world.database, syncPauses, () =>
      recorder().started("outage", at(0)),
    );
    expect(first.writer.status).toBe("fulfilled");
    expect(first.tablesWithRows).toEqual([]);
  });

  test("a pause that Delete all data drops resolves", async () => {
    const pauses = recorder();
    await pauses.started("outage", at(0));
    await deleteWithLock(world.database.app, deleteEverything);
    await pauses.becamePartial();
    await pauses.ended("outage", at(MINUTE));
    await pauses.started("rate_limit", at(MINUTE));
    expect(await rows()).toEqual([]);
  });

  test("a write of a pause ends at its time limit", async () => {
    await world.database.owner.transaction(async (transaction) => {
      await transaction.execute(sql`lock table sync_pauses in access exclusive mode`);
      const startedAt = performance.now();
      await expect(recorder().started("outage", at(0))).rejects.toThrow();
      expect(performance.now() - startedAt).toBeLessThan(15 * SECOND);
    });
    expect(await rows()).toEqual([]);
  });
});

test("the apps of a test come in a fixed order, so the same seed gives the same choice", async () => {
  const probe = createProbe({ ...partOptions(), send: () => Promise.reject(new Error("sent")) });
  const [hidden] = world.apps;
  const before = await probe.apps();
  expect(before).toHaveLength(3);
  expect(before.map(({ appId }) => appId)).toEqual(before.map(({ appId }) => appId).toSorted());
  // Now both the table and its index on `next_sync_at` give them the other way round.
  for (const [index, { appId }] of [...before.entries()].toReversed()) {
    const nextSyncAt = at(-index * MINUTE);
    await world.database.owner.update(apps).set({ nextSyncAt }).where(eq(apps.id, appId));
  }
  expect(await probe.apps()).toEqual(before);

  const change = { visibility: "hidden", hiddenAt: new Date() } as const;
  await world.database.owner
    .update(apps)
    .set(change)
    .where(eq(apps.id, present(hidden).id));
  expect((await probe.apps()).map(({ appId }) => appId)).not.toContain(present(hidden).id);
});

test("every handler of the worker gets the same gateway and the same token memory", async () => {
  contexts.length = 0;
  const worker = runInProcess({ databaseUrl: (await postgres.createDatabase()).appUrl });
  await worker.reached(15 * SECOND);
  worker.advance(15 * SECOND);
  await worker.said("the worker works");
  expect(contexts).toHaveLength(7);
  const [first, ...others] = contexts as WorkerContext[];
  expect(first?.gateway).toMatchObject({ rest: expect.any(Function) as unknown });
  expect(first?.tokens).toMatchObject({ get: expect.any(Function) as unknown });
  for (const { gateway, tokens } of others) {
    expect(gateway).toBe(first?.gateway);
    expect(tokens).toBe(first?.tokens);
  }
});
