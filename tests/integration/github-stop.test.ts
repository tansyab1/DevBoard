import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { readConfig } from "@/platform/config";
import { openDatabase } from "@/platform/db";
import { connectionOptions } from "@/platform/db/address";
import { writeWithLock } from "@/platform/db/instance-lock";
import { JOBS } from "@/platform/jobs";
import { createLogger } from "@/platform/logging";
import type { Clock, WorkerContext } from "@/worker/context";
import type { MakeHandlers } from "@/worker/handlers/make-handler";
import { runWorker } from "@/worker/run";
import { HOUR, SECOND, startWorld, type World } from "./support/github";
import { LOCK } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";
import { temporaryFile, workerSettings } from "./support/worker";

const { contexts, work } = vi.hoisted(() => ({
  contexts: [] as WorkerContext[],
  /** What a sync does. */
  work: { sync: (context: WorkerContext): Promise<void> => Promise.resolve(void context) },
}));
vi.mock("@/worker/handlers/app-sync", async (load) => {
  const { appSync } = await load<{ appSync: MakeHandlers }>();
  const withWork: MakeHandlers = (context) => {
    contexts.push(context);
    return appSync(context).map((handler) => ({ ...handler, run: () => work.sync(context) }));
  };
  return { appSync: withWork };
});

const postgres = setupPostgres();
let world: World;

beforeEach(async () => {
  world = await startWorld(postgres);
});
afterEach(() => world.close());

describe("the stop of the whole worker", () => {
  let openWaits = 0;
  /** Real for short waits, and without the 15 seconds after the lock. Longer ones end with their signal. */
  const clock: Clock = {
    now: () => performance.now(),
    wait: (ms, signal) => {
      if (ms === 15 * SECOND) return Promise.resolve();
      openWaits++;
      const wait = sleep(ms <= 2 * SECOND ? ms : HOUR, undefined, { signal });
      return wait.finally(() => openWaits--);
    },
  };

  /** A worker on the database and the fake GitHub of `world`. */
  async function startWorker() {
    const { appUrl } = world.database;
    const config = readConfig("worker", {
      ...workerSettings(appUrl, temporaryFile("not read")),
      GITHUB_APP_ID: world.fake.credentials.appId,
      GITHUB_API_URL: world.fake.urls.api,
      GITHUB_WEB_URL: world.fake.urls.web,
    });
    contexts.length = 0;
    openWaits = 0;
    const messages: unknown[] = [];
    const stopping = new AbortController();
    const exit = vi.fn<(code: number) => void>();
    const ended = runWorker({
      config,
      appKey: world.appKey,
      database: openDatabase("worker", config),
      lockConnection: connectionOptions("worker", "test", appUrl),
      signal: stopping.signal,
      exit,
      clock,
      log: createLogger((line) => messages.push((JSON.parse(line) as { msg: unknown }).msg)),
      healthPort: 0,
    });
    onTestFinished(async () => {
      stopping.abort();
      await ended;
    });
    await vi.waitFor(() => expect(messages).toContain("the worker works"), 60 * SECOND);
    return { context: present(contexts[0]), ended, exit, stop: () => stopping.abort() };
  }

  test("a sync that runs can still ask GitHub, also when its requests have to wait", async () => {
    const [started, stopped] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const ends: string[] = [];
    work.sync = async ({ gateway }) => {
      started.resolve();
      await stopped.promise;
      // The pace of the gateway lets the later ones wait.
      for (const app of [0, 1, 2]) {
        const end = gateway.rest(world.read(app)).then(
          () => "done",
          (error: unknown) => String(error),
        );
        ends.push(await end);
      }
    };
    const { context, ended, exit, stop } = await startWorker();
    const { id: appId } = present(world.apps[0]);
    await writeWithLock(world.database.app, LOCK, (transaction) =>
      context.jobs.send(transaction, JOBS.appSync, { appId }),
    );
    await started.promise;
    stop();
    // By now everything that does not wait for the job has stopped.
    await sleep(300);
    stopped.resolve();
    await ended;
    expect(ends).toEqual(["done", "done", "done"]);
    expect(exit.mock.calls).toEqual([[0]]);
  });

  test("an open breaker does not hold it up, and nothing of it goes on", async () => {
    const { context, ended, exit, stop } = await startWorker();
    world.fail({});
    await expect(context.gateway.rest(world.read())).rejects.toMatchObject({
      code: "github_unavailable",
    });
    await vi.waitFor(async () => expect(await world.pauses()).toMatchObject([{ endedAt: null }]));
    const startedAt = performance.now();
    stop();
    await ended;
    expect(performance.now() - startedAt).toBeLessThan(10 * SECOND);
    expect(exit.mock.calls).toEqual([[0]]);
    // Without the end of its wait, the breaker would ask GitHub again after 30 seconds. The next worker
    // ends the row (heartbeat.test.ts).
    await vi.waitFor(() => expect(openWaits).toBe(0));
  });
});
