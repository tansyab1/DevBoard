import { asc, eq } from "drizzle-orm";
import { createPrivateKey } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, vi } from "vitest";
import { z } from "zod";
import { readConfig } from "@/platform/config";
import { apps, githubConnection, rateLimitState, syncPauses } from "@/platform/db/schema";
import { GatewayError, type RestRequest } from "@/platform/github/gateway";
import { createOutboundFetch, type OutboundFetch } from "@/platform/http/outbound";
import type { Jobs } from "@/platform/jobs";
import { createLogger } from "@/platform/logging";
import { createMetrics } from "@/platform/metrics";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import { startFakeGithub } from "@/tools/fake-github/server";
import { connectGithub } from "@/worker/github";
import { activeInstance } from "./jobs";
import type { TestPostgres } from "./postgres";
import { insertApp, present } from "./schema";
import { temporaryFile, workerSettings } from "./worker";

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
/** The wait before a retry is not longer. */
const SHORT = 2 * SECOND;
export const LIMIT = 5_000;
export const CAP = LIMIT / 2;
export const FULL_BUCKET = 60;
export const TEST_EVERY = 30 * SECOND;

export type World = Awaited<ReturnType<typeof startWorld>>;
type LimitRow = typeof rateLimitState.$inferSelect;

/** The numbers of a small, fixed sequence, so that a choice can be repeated. */
export function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

/**
 * The connection to GitHub as the worker makes it, with a real database and the fake GitHub. Waits of up to
 * 2 seconds are real. Longer ones end when the test moves the time.
 */
export async function startWorld(postgres: TestPostgres, appCount = 3) {
  const [database, fake] = await Promise.all([activeInstance(postgres), startFakeGithub()]);
  const { app, owner } = database;
  const { control } = fake;
  for (let number = 4; number <= appCount; number++)
    control.putRepository({ name: `app-${number}` });
  await owner
    .insert(githubConnection)
    .values({ installationId: INSTALLATION_ID, status: "connected" });
  const { accounts, repositories } = control.state();
  for (const { id, ownerId, name } of repositories.slice(0, appCount)) {
    const { login } = present(accounts.find((account) => account.id === ownerId));
    const values = { githubRepoId: id, ownerLogin: login, name, lastSyncedAt: new Date() };
    await insertApp(database, values);
  }
  const appRows = await app.select().from(apps).orderBy(asc(apps.githubRepoId));

  let passed = 0;
  let waits: readonly { readonly ms: number; readonly due: number; readonly end: () => void }[] =
    [];
  const now = () => Date.now() + passed;
  const wait = (ms: number, signal: AbortSignal): Promise<void> =>
    ms <= SHORT
      ? sleep(ms, undefined, { signal })
      : new Promise((resolve, reject) => {
          const leave = () => {
            waits = waits.filter((other) => other !== entry);
            reject(signal.reason as Error);
          };
          const entry = {
            ms,
            due: now() + ms,
            end: () => {
              signal.removeEventListener("abort", leave);
              resolve();
            },
          };
          if (signal.aborted) return reject(signal.reason as Error);
          waits = [...waits, entry];
          signal.addEventListener("abort", leave, { once: true });
        });
  /** Moves the time here and at GitHub. */
  const pass = (ms: number) => {
    passed += ms;
    control.advanceClock({ ms });
    const ready = waits.filter(({ due }) => due <= now());
    waits = waits.filter(({ due }) => due > now());
    for (const { end } of ready) end();
  };

  const settings = {
    ...workerSettings(database.appUrl, temporaryFile("not read")),
    GITHUB_APP_ID: fake.credentials.appId,
    GITHUB_API_URL: fake.urls.api,
    GITHUB_WEB_URL: fake.urls.web,
  };
  const config = readConfig("worker", settings);
  const lines: Record<string, unknown>[] = [];
  const metrics = createMetrics();
  const signals: AbortSignal[] = [];
  const outbound = createOutboundFetch(config);
  const fetch: OutboundFetch = (url, init) => {
    if (init?.signal) signals.push(init.signal);
    return outbound(url, init);
  };
  const jobs = { send: vi.fn<Jobs["send"]>() };
  const appKey = createPrivateKey(fake.credentials.privateKey);
  const connect = (seed = 1) =>
    connectGithub({
      config,
      appKey,
      database: app,
      jobs,
      clock: { now: () => performance.now(), wait },
      log: createLogger((line) => lines.push(JSON.parse(line) as Record<string, unknown>)),
      now,
      random: seeded(seed),
      fetch,
      metrics,
    });

  const world = {
    database,
    fake,
    control,
    apps: appRows,
    jobs,
    lines,
    metrics,
    signals,
    appKey,
    now,
    pass,
    waits: () => waits,
    connection: connect(),
    /** A new process, after the last one has ended. */
    restart: async (seed?: number) => {
      await world.connection.stop();
      world.connection = connect(seed);
    },
    close: async () => {
      await world.connection.stop();
      await fake.close();
    },

    nameOf: (index: number) => {
      const { ownerLogin, name } = present(appRows[index]);
      return `${ownerLogin}/${name}`;
    },
    /** A read of the repository of an app, as a sync sends it. */
    read: (index = 0, more: Partial<RestRequest> = {}): RestRequest => {
      const { id, ownerLogin, name } = present(appRows[index]);
      return {
        route: "GET /repos/{owner}/{repo}",
        repository: { appId: id, owner: ownerLogin, name },
        purpose: "scheduled",
        schema: z.unknown(),
        mayRetry: false,
        ...more,
      };
    },
    /** `done`, or the error. */
    send: (request: RestRequest): Promise<unknown> =>
      world.connection.gateway.rest(request).then(
        () => "done",
        (error: unknown) => {
          if (error instanceof GatewayError) return error;
          throw error;
        },
      ),
    sync: async (index = 0, more: Partial<RestRequest> = {}): Promise<unknown> => {
      const end = await world.send(world.read(index, more));
      return end instanceof GatewayError ? end.code : end;
    },
    sent: (kind?: string) => control.requests(kind === undefined ? {} : { kind }),
    /** The repositories that were asked for since the last call. */
    asked: () => {
      const names = control.requests({ kind: "repository" }).map(({ repository }) => repository);
      control.clearRequests();
      return names;
    },
    fail: (match: Parameters<typeof control.addFault>[0]["match"], status = 502) =>
      control.addFault({ match, effect: { type: "answer", status } }),

    pauses: () => app.select().from(syncPauses).orderBy(asc(syncPauses.startedAt)),
    limits: async (): Promise<LimitRow> =>
      present(
        (await app.select().from(rateLimitState).where(eq(rateLimitState.resource, "rest")))[0],
      ),
    setLimits: (row: Partial<LimitRow>) => {
      const set = {
        limit: LIMIT,
        resetAt: new Date(now() + HOUR),
        scheduledTokens: FULL_BUCKET,
        refilledAt: new Date(now()),
        ...row,
      };
      return owner
        .insert(rateLimitState)
        .values({ resource: "rest", ...set })
        .onConflictDoUpdate({ target: rateLimitState.resource, set });
    },
    /** All 50% are used, also the share of the scheduled sync. */
    useAll: (resetInMs = HOUR) =>
      world.setLimits({ used: CAP, scheduledTokens: 0, resetAt: new Date(now() + resetInMs) }),
    setStatus: (status: "connected" | "excess_permissions") =>
      owner.update(githubConnection).set({ status }),

    /** The breaker waits for its next test. */
    isWaiting: () =>
      vi.waitUntil(() => waits.some(({ ms }) => ms === TEST_EVERY), { timeout: 20_000 }),
    /** GitHub is out for these requests, and the breaker is open. There is a token already. */
    open: async (match: Parameters<typeof control.addFault>[0]["match"] = {}) => {
      await world.connection.tokens.get();
      world.fail(match);
      expect(await world.sync()).toBe("github_unavailable");
      await world.isWaiting();
      await vi.waitFor(async () => expect(await world.pauses()).toHaveLength(1));
      world.asked();
    },
    /** The next test of the open breaker, which does not close it. */
    nextTest: async () => {
      await world.isWaiting();
      pass(TEST_EVERY);
      await world.isWaiting();
    },
    /** The next test of the open breaker, which closes it. */
    lastTest: async () => {
      await world.isWaiting();
      pass(TEST_EVERY);
      await world.hasEnded();
    },
    hasEnded: () =>
      vi.waitFor(
        async () => {
          const rows = await world.pauses();
          expect(rows).not.toEqual([]);
          expect(rows.filter(({ endedAt }) => endedAt === null)).toEqual([]);
        },
        { timeout: 20_000 },
      ),
  };
  // The buckets of the scheduled sync and of the star history are empty when DevBoard is new.
  await world.setLimits({ used: 0, starTokens: 8 });
  return world;
}
