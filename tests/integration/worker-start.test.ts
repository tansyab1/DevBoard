import { createPrivateKey, randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type * as JobsModule from "@/platform/jobs";
import { startJobs } from "@/platform/jobs";
import { createSealedAppKey } from "@/platform/seal";
import type { WorkerContext } from "@/worker/context";
import { startHeartbeat } from "@/worker/heartbeat";
import { startMetrics } from "@/worker/metrics";
import { registerQueues } from "@/worker/register";
import { setupPostgres } from "./support/postgres";
import { proxyTo, type CleanUps } from "./support/proxy";
import {
  lockAnswered,
  PLAIN_KEY,
  runInProcess,
  startReal,
  temporaryFile,
  workerSettings,
} from "./support/worker";
import { setupBundle } from "./support/worker-bundle";

vi.mock("@/platform/jobs", async (importOriginal) => {
  const original = await importOriginal<typeof JobsModule>();
  return { ...original, startJobs: vi.fn(original.startJobs) };
});
vi.mock("@/worker/heartbeat", () => ({ startHeartbeat: vi.fn() }));
vi.mock("@/worker/register", () => ({ registerQueues: vi.fn() }));
vi.mock("@/worker/metrics", () => ({ startMetrics: vi.fn() }));

const LOCK_TAKEN = "the worker holds the lock";
const STANDBY = "the worker stands by, because another one holds the lock";
const WORKING = "the worker works";
const NOT_STARTED = "the process did not start";
const TAKEOVER_MS = 15_000;
const RETRY_MS = 2_000;
const STOP_LIMIT_MS = 28_000;
const REAL_TEST_MS = 300_000;
const NO_DATABASE = "postgres://runtime:marker-password@127.0.0.1:1/devboard";

const postgres = setupPostgres();
const bundle = setupBundle();
const cleanUps: CleanUps = [];
/** What starts and stops, in this order. */
let steps: string[];

const PARTS = [
  ["heartbeat", startHeartbeat],
  ["queues", registerQueues],
  ["metrics", startMetrics],
] as const;

beforeEach(async () => {
  steps = [];
  for (const [name, part] of PARTS) {
    vi.mocked(part).mockImplementation(() => {
      steps.push(`${name} started`);
      return Promise.resolve(() => void steps.push(`${name} stopped`));
    });
  }
  const { startJobs: realStart } = await vi.importActual<typeof JobsModule>("@/platform/jobs");
  vi.mocked(startJobs).mockImplementation(async (options) => {
    const jobs = await realStart(options);
    steps.push("pg-boss started");
    return {
      ...jobs,
      prepareQueues: async () => {
        await jobs.prepareQueues();
        steps.push("prepareQueues");
      },
      closeLeftJobs: async () => {
        steps.push("closeLeftJobs");
        return jobs.closeLeftJobs();
      },
      stop: async (stopOptions) => {
        await jobs.stop(stopOptions);
        steps.push(`pg-boss stopped within ${stopOptions?.timeoutMs}`);
      },
    };
  });
});

afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0).toReversed()) await cleanUp();
});

async function working(addresses?: { databaseUrl: string; lockUrl?: string }) {
  const databaseUrl = addresses?.databaseUrl ?? (await postgres.createDatabase()).appUrl;
  const worker = runInProcess({ ...addresses, databaseUrl });
  await worker.reached(TAKEOVER_MS);
  worker.advance(TAKEOVER_MS);
  await worker.said(WORKING);
  return worker;
}

test("it starts heartbeat, queues and metrics once, after it holds the lock", async () => {
  const worker = runInProcess({ databaseUrl: (await postgres.createDatabase()).appUrl });
  await worker.said(LOCK_TAKEN);
  await worker.reached(TAKEOVER_MS);
  expect(steps).toEqual([]);

  worker.advance(TAKEOVER_MS);
  await worker.said(WORKING);
  expect(steps).toEqual([
    "pg-boss started",
    "prepareQueues",
    "closeLeftJobs",
    "heartbeat started",
    "queues started",
    "metrics started",
  ]);
  const [context] = vi.mocked(startHeartbeat).mock.calls[0] ?? [];
  expect(Object.keys(context as WorkerContext).toSorted()).toEqual(
    [
      "appKey",
      "clock",
      "config",
      "database",
      "gateway",
      "jobs",
      "log",
      "ticks",
      "tokens",
    ].toSorted(),
  );
});

test("a standby starts none of them", async () => {
  const databaseUrl = (await postgres.createDatabase()).appUrl;
  await working({ databaseUrl });
  steps.length = 0;
  const standby = runInProcess({ databaseUrl });
  await standby.said(STANDBY);
  await standby.reached(RETRY_MS);
  standby.advance(RETRY_MS);
  await standby.reached(RETRY_MS);
  expect(steps).toEqual([]);
  expect(standby.database.$client.totalCount).toBe(0);
});

describe("the stop", () => {
  test("SIGTERM stops them in reverse order", async () => {
    const worker = await working();
    steps.length = 0;
    worker.stop();
    await worker.ended;
    // The heartbeat goes on while the last jobs end, so that no gap is recorded for their time.
    expect(steps).toEqual([
      "metrics stopped",
      "queues stopped",
      "pg-boss stopped within 25000",
      "heartbeat stopped",
    ]);
    expect(worker.exit.mock.calls).toEqual([[0]]);
    expect(worker.database.$client.ended).toBe(true);
    // The lock and the port are free, so the next worker can start.
    await expect(worker.askHealth()).rejects.toThrow();
  });

  test("the lock is free only after the last write has ended", async () => {
    const { appUrl, owner } = await postgres.createDatabase();
    const worker = await working({ databaseUrl: appUrl });
    // The write waits for this client, so it is still open when everything else has stopped.
    const holder = await owner.$client.connect();
    cleanUps.push(() => holder.release(true));
    await holder.query("CREATE TABLE public.late (id int); GRANT INSERT ON public.late TO PUBLIC");
    await holder.query("BEGIN; LOCK TABLE public.late");
    const write = worker.database.$client.query("INSERT INTO public.late VALUES (1)");
    write.catch(() => {}); // Awaited below.
    const waiting =
      "SELECT 1 FROM pg_locks WHERE relation = 'public.late'::regclass AND NOT granted";
    await vi.waitUntil(async () => (await holder.query(waiting)).rowCount === 1, {
      timeout: 60_000,
    });
    worker.stop();
    await vi.waitUntil(() => worker.database.$client.ending, { timeout: 60_000 });

    const next = runInProcess({ databaseUrl: appUrl });
    await Promise.race([next.said(STANDBY), next.said(LOCK_TAKEN)]);
    expect(next.lines.map(({ msg }) => msg)).toContain(STANDBY);

    await holder.query("COMMIT");
    await write;
    await worker.ended;
    await next.reached(RETRY_MS);
    next.advance(RETRY_MS);
    await next.said(LOCK_TAKEN);
  });

  test("a stop of a standby ends it at once", async () => {
    const databaseUrl = (await postgres.createDatabase()).appUrl;
    await working({ databaseUrl });
    const standby = runInProcess({ databaseUrl });
    await standby.said(STANDBY);
    await standby.reached(RETRY_MS);
    standby.stop();
    await standby.ended;
    expect(standby.exit.mock.calls).toEqual([[0]]);
  });

  test("a stop during the wait of a takeover starts nothing", async () => {
    const worker = runInProcess({ databaseUrl: (await postgres.createDatabase()).appUrl });
    await worker.reached(TAKEOVER_MS);
    worker.stop();
    await worker.ended;
    expect(steps).toEqual([]);
    expect(worker.exit.mock.calls).toEqual([[0]]);
  });

  test("a stop before the lock connection is open takes no lock", async () => {
    const worker = runInProcess({ databaseUrl: (await postgres.createDatabase()).appUrl });
    worker.stop();
    await worker.ended;
    expect(worker.lines.map(({ msg }) => msg)).not.toContain(LOCK_TAKEN);
    expect(worker.exit.mock.calls).toEqual([[0]]);
  });

  test("a stop during the start stops only what has started", async () => {
    const { appUrl } = await postgres.createDatabase();
    const worker = runInProcess({ databaseUrl: appUrl });
    vi.mocked(startHeartbeat).mockImplementation(() => {
      worker.stop();
      return Promise.resolve(() => void steps.push("heartbeat stopped"));
    });
    await worker.reached(TAKEOVER_MS);
    worker.advance(TAKEOVER_MS);
    await worker.ended;
    expect(steps).toEqual([
      "pg-boss started",
      "prepareQueues",
      "closeLeftJobs",
      "pg-boss stopped within 25000",
      "heartbeat stopped",
    ]);
    expect(worker.exit.mock.calls).toEqual([[0]]);
  });

  test("a silent database cannot hold it for longer than 28 seconds", async () => {
    const { appUrl } = await postgres.createDatabase();
    const proxy = await proxyTo(appUrl, cleanUps);
    // The lock has another connection, so its own check does not end the process first.
    const worker = await working({ databaseUrl: proxy.url, lockUrl: appUrl });
    // The 15 seconds of the takeover made it check the lock. The next step would end the limit of that check.
    await lockAnswered(worker, 2, worker.exit);
    proxy.state.isSilent = true;
    // Without an answer the worker would wait for as long as its pool does.
    void worker.database.$client.query("select 1").catch(() => {});
    worker.stop();
    await worker.reached(STOP_LIMIT_MS);
    worker.advance(STOP_LIMIT_MS - 1);
    await new Promise((resolve) => setImmediate(resolve));
    expect(worker.exit).not.toHaveBeenCalled();
    worker.advance(1);
    await vi.waitUntil(() => worker.exit.mock.calls.length > 0);
    expect(worker.exit.mock.calls[0]).toEqual([1]);
    proxy.disconnect();
  });

  test("a part that fails to stop does not keep the others, and the code is not 0", async () => {
    vi.mocked(startMetrics).mockResolvedValue(() => Promise.reject(new Error("no")));
    const worker = await working();
    steps.length = 0;
    worker.stop();
    await worker.ended;
    expect(steps).toContain("heartbeat stopped");
    expect(worker.exit.mock.calls).toEqual([[1]]);
  });
});

describe("a failed start", () => {
  test("ends the process with 1 when a part fails", async () => {
    vi.mocked(registerQueues).mockRejectedValue(new Error("no queue"));
    const worker = runInProcess({ databaseUrl: (await postgres.createDatabase()).appUrl });
    await worker.reached(TAKEOVER_MS);
    worker.advance(TAKEOVER_MS);
    await worker.ended;
    expect(worker.exit.mock.calls).toEqual([[1]]);
    expect(steps).not.toContain("metrics started");
    worker.stop();
  });

  test("a part that fails after the signal is reported, and the rest is stopped", async () => {
    const worker = runInProcess({ databaseUrl: (await postgres.createDatabase()).appUrl });
    vi.mocked(registerQueues).mockImplementation(() => {
      worker.stop();
      return Promise.reject(new Error("no queue"));
    });
    await worker.reached(TAKEOVER_MS);
    worker.advance(TAKEOVER_MS);
    await worker.ended;
    expect(steps.at(-1)).toBe("heartbeat stopped");
    expect(worker.exit.mock.calls).toEqual([[1]]);
  });
});

describe.concurrent("the real entry point", () => {
  interface Setting {
    readonly change: Record<string, string>;
    readonly names: string;
  }
  const encryptionKey = randomBytes(32).toString("base64");

  test("the entry point checks the configuration and guards the console", async ({
    onTestFinished: onFinished,
  }) => {
    // An empty value counts as missing.
    const settings = workerSettings("", temporaryFile(PLAIN_KEY, onFinished));
    const before = `console.log("marker-console"); process.once("exit", () => console.log("marker-console"));`;
    const worker = startReal({ bundle: bundle(), settings, before, onFinished });
    expect(await worker.exited).toBe(1);
    expect((await worker.said(NOT_STARTED)).reason).toContain("- DATABASE_URL is missing");
    // The first text comes before the guard, the second one after it.
    expect(worker.output().match(/marker-console/g)).toHaveLength(1);
    expect(worker.output()).toContain("console output withheld");
  });

  test("a stray error ends the process and prints no text of it", async ({
    onTestFinished: onFinished,
  }) => {
    const { appUrl } = await postgres.createDatabase();
    const settings = workerSettings(appUrl, temporaryFile(PLAIN_KEY, onFinished));
    const before = `process.once("SIGUSR2", () => void Promise.reject(new Error("marker-error")));`;
    const worker = startReal({ bundle: bundle(), settings, before, onFinished });
    await worker.said(LOCK_TAKEN);
    worker.child.kill("SIGUSR2");
    expect(await worker.exited).toBe(1);
    await worker.said("unhandled rejection");
    expect(worker.output()).not.toContain("marker-error");
  });

  // NR-007, "Sealed key", and NR-020, "Wrong configuration".
  test.for<[string, (keyFile: string) => Setting]>([
    [
      "an unsealed key in production",
      (keyFile) => {
        writeFileSync(keyFile, PLAIN_KEY);
        return {
          change: { DEVBOARD_ENV: "production", APP_URL: "https://devboard.example" },
          names: "GITHUB_APP_KEY_SEALED_FILE",
        };
      },
    ],
    [
      "a wrong encryption key",
      () => ({
        change: { APP_ENCRYPTION_KEY: randomBytes(32).toString("base64") },
        names:
          "GITHUB_APP_KEY_SEALED_FILE does not open with APP_ENCRYPTION_KEY, because the key is wrong",
      }),
    ],
    [
      "a changed key file",
      (keyFile) => {
        const text = readFileSync(keyFile, "utf8").trimEnd();
        const at = text.length - 10;
        const other = text[at] === "A" ? "B" : "A";
        writeFileSync(keyFile, text.slice(0, at) + other + text.slice(at + 1));
        return { change: {}, names: "GITHUB_APP_KEY_SEALED_FILE does not open" };
      },
    ],
    [
      "certificate checks that are turned off",
      () => ({
        change: { NODE_TLS_REJECT_UNAUTHORIZED: "0" },
        names: "NODE_TLS_REJECT_UNAUTHORIZED",
      }),
    ],
    [
      "a database address without TLS in production",
      () => ({
        change: { DEVBOARD_ENV: "production", APP_URL: "https://devboard.example" },
        names: "DATABASE_URL must use sslmode=verify-full",
      }),
    ],
  ])("does not start with %s", async ([, prepare], { onTestFinished: onFinished }) => {
    const keyFile = temporaryFile("", onFinished);
    rmSync(keyFile);
    createSealedAppKey(keyFile, createPrivateKey(PLAIN_KEY), encryptionKey);
    const { change, names } = prepare(keyFile);
    const settings = {
      ...workerSettings(NO_DATABASE, keyFile),
      APP_ENCRYPTION_KEY: encryptionKey,
      ...change,
    };
    const worker = startReal({ bundle: bundle(), settings, onFinished });
    expect(await worker.exited).toBe(1);
    expect((await worker.said(NOT_STARTED)).reason).toContain(names);
    for (const secret of [encryptionKey, settings.APP_ENCRYPTION_KEY, keyFile, "marker-password"]) {
      expect(worker.output()).not.toContain(secret);
    }
  });

  test("ends with 1 when the database cannot be reached", async ({
    onTestFinished: onFinished,
  }) => {
    const settings = workerSettings(NO_DATABASE, temporaryFile(PLAIN_KEY, onFinished));
    const worker = startReal({ bundle: bundle(), settings, onFinished });
    expect(await worker.exited).toBe(1);
    expect(worker.output()).not.toContain("marker-password");
  });

  test.for(["SIGTERM", "SIGINT"] as const)(
    "%s ends a working process with 0, also when it comes twice",
    { timeout: REAL_TEST_MS },
    async (signal, { onTestFinished: onFinished }) => {
      const { appUrl } = await postgres.createDatabase();
      const settings = workerSettings(appUrl, temporaryFile(PLAIN_KEY, onFinished));
      const worker = startReal({ bundle: bundle(), settings, onFinished });
      await worker.said(WORKING);
      worker.child.kill(signal);
      worker.child.kill(signal);
      expect(await worker.exited).toBe(0);
      await worker.said("the worker has stopped");
    },
  );

  test(
    "a silent database ends the process with 1",
    { timeout: REAL_TEST_MS },
    async ({ onTestFinished: onFinished }) => {
      const own: CleanUps = [];
      onFinished(async () => {
        for (const cleanUp of own.toReversed()) await cleanUp();
      });
      const proxy = await proxyTo((await postgres.createDatabase()).appUrl, own);
      const settings = workerSettings(proxy.url, temporaryFile(PLAIN_KEY, onFinished));
      const worker = startReal({ bundle: bundle(), settings, onFinished });
      await worker.said(WORKING);
      proxy.state.isSilent = true;
      expect(await worker.exited).toBe(1);
      await worker.said("the connection of the worker lock was lost");
    },
  );
});
