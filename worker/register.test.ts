import { randomUUID } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";
import { readInstanceState, writeWithLock } from "@/platform/db/instance-lock";
import { JOBS, type JobContext, type JobHandler, type Jobs } from "@/platform/jobs";
import type { Logger } from "@/platform/logging";
import type { WorkerContext } from "./context";
import { isSnapshotDue } from "./handlers/daily-snapshot";
import type * as SnapshotModule from "./handlers/daily-snapshot";
import { isMaintenanceDue } from "./handlers/maintenance";
import type * as MaintenanceModule from "./handlers/maintenance";
import { queueTick, registerQueues } from "./register";
import { createTickClock } from "./tick-clock";

/* The real queues and the database are in tests/integration/worker-queues.test.ts. */

vi.mock("@/platform/db/instance-lock", () => ({
  readInstanceState: vi.fn(),
  writeWithLock: vi.fn(),
}));

vi.mock("./handlers/maintenance", async (importOriginal) => ({
  ...(await importOriginal<typeof MaintenanceModule>()),
  isMaintenanceDue: vi.fn(),
}));

vi.mock("./handlers/daily-snapshot", async (importOriginal) => ({
  ...(await importOriginal<typeof SnapshotModule>()),
  isSnapshotDue: vi.fn(),
}));

/** The table of ADR-0004, and the workers of each queue. */
const QUEUES = [
  ["schedule-tick", "exclusive", undefined, 1],
  ["installation-reconcile", "stately", undefined, 1],
  ["app-sync-scheduled", "stately", "appId", 4],
  ["app-sync", "stately", "appId", 4],
  ["app-enrich", "stately", "appId", 1],
  ["star-backfill", "stately", "appId", 1],
  ["daily-snapshot", "exclusive", undefined, 1],
  ["maintenance", "exclusive", undefined, 1],
];

let handlers: JobHandler[];
let schedules: Record<string, string>;
let now: number;

beforeEach(() => {
  [handlers, schedules, now] = [[], {}, 0];
  vi.mocked(readInstanceState).mockResolvedValue({ status: "active", dataGeneration: 7 });
  vi.mocked(isMaintenanceDue).mockResolvedValue(false);
  vi.mocked(isSnapshotDue).mockResolvedValue(false);
  vi.mocked(writeWithLock).mockImplementation(async (_db, _options, write) => ({
    outcome: "written",
    value: await write("transaction" as never, { status: "active", dataGeneration: 7 }),
  }));
});

/** Everything that is not named here throws when it is used. */
const only = <T extends object>(parts: Partial<T>, name: string): T =>
  new Proxy(parts as T, {
    get(target, key) {
      if (key in target) return target[key as keyof T];
      throw new Error(`${name}.${String(key)} was used`);
    },
  });

async function register(minutes: number | null = 15, log: Partial<Logger> = {}) {
  const ticks = createTickClock(() => now);
  ticks.begin();
  const send = vi.fn<Jobs["send"]>().mockResolvedValue("queued");
  const rows = minutes === null ? [] : [{ minutes }];
  let isRegistering = true;
  const database = {
    select: () => {
      if (!isRegistering) throw new Error("a stub read from the database");
      return { from: () => Promise.resolve(rows) };
    },
  };
  const jobs = only<Jobs>(
    {
      work: (handler) => Promise.resolve(void handlers.push(handler)),
      schedule: ({ queue }, cron) => Promise.resolve(void (schedules[queue] = cron)),
      send,
    },
    "jobs",
  );
  const context = only<WorkerContext>(
    { jobs, ticks, database: database as never, log: only<Logger>(log, "log") },
    "context",
  );
  const stop = await registerQueues(context);
  isRegistering = false;
  return { stop, send, ticks, context };
}

test("every queue of ADR-0004 is registered with its policy", async () => {
  const { stop } = await register();
  expect(handlers.map(({ job }) => [job.queue, job.policy, job.key, job.workers])).toEqual(QUEUES);
  // `run.ts` stops pg-boss, and there is nothing else to stop.
  expect(stop()).toBeUndefined();
});

test("each stub ends its job without work", async () => {
  await register();
  const write = vi.fn(writeWithLock);
  const context: JobContext = {
    jobId: "",
    signal: new AbortController().signal,
    write: write as never,
  };
  vi.mocked(writeWithLock).mockClear();
  const finished = [
    "schedule-tick",
    "installation-reconcile",
    "app-sync-scheduled",
    "app-sync",
    "app-enrich",
    "daily-snapshot",
    "maintenance",
  ];
  const stubs = handlers.filter(({ job }) => !finished.includes(job.queue));
  for (const { job, run } of stubs) {
    await expect(run({ appId: randomUUID() }, context), job.queue).resolves.toBeUndefined();
  }
  expect(stubs).toHaveLength(QUEUES.length - finished.length);
  expect(write).not.toHaveBeenCalled();
  expect(writeWithLock).not.toHaveBeenCalled();
});

test("only a tick that has ended keeps /healthz from failing", async () => {
  const { ticks } = await register();
  // What the tick does otherwise is in tests/integration/tick.test.ts.
  const write: JobContext["write"] = () =>
    Promise.resolve({ outcome: "refused", reason: "unconfigured" });
  const run = (queue: string) =>
    handlers
      .find(({ job }) => job.queue === queue)
      ?.run(queue === "star-backfill" ? { appId: randomUUID() } : null, {
        jobId: "",
        signal: new AbortController().signal,
        write,
      });
  now = 180_000;
  await run("star-backfill");
  expect(ticks.isLate()).toBe(true);
  await run("schedule-tick");
  expect(ticks.isLate()).toBe(false);
});

test.each([5, 10, 15])(
  "the reconcile runs every %i minutes, as the setting says",
  async (minutes) => {
    await register(minutes);
    expect(schedules).toEqual({
      "schedule-tick": "* * * * *",
      "installation-reconcile": `*/${minutes} * * * *`,
      "daily-snapshot": "10 0 * * *",
      maintenance: "30 3 * * *",
    });
  },
);

test("a tick is queued at once, with the lock and the generation", async () => {
  const { send, context } = await register();
  expect(vi.mocked(writeWithLock).mock.calls).toEqual([
    [context.database, { lock: "key share", generation: 7 }, expect.any(Function)],
  ]);
  expect(send.mock.calls).toEqual([["transaction", JOBS.scheduleTick, null]]);
});

test("a tick can be queued at any other time in the same way", async () => {
  const { send, context } = await register();
  send.mockClear();
  vi.mocked(writeWithLock).mockClear();
  vi.mocked(readInstanceState).mockResolvedValue({ status: "active", dataGeneration: 8 });
  await queueTick(context);
  expect(vi.mocked(writeWithLock).mock.calls).toEqual([
    [context.database, { lock: "key share", generation: 8 }, expect.any(Function)],
  ]);
  expect(send.mock.calls).toEqual([["transaction", JOBS.scheduleTick, null]]);
});

test.each([
  ["maintenance", isMaintenanceDue, JOBS.maintenance],
  ["daily-snapshot", isSnapshotDue, JOBS.dailySnapshot],
])(
  "a missed run of %s is queued at once, with the lock and the generation",
  async (_, isDue, job) => {
    vi.mocked(isDue).mockResolvedValue(true);
    const { send, context } = await register();
    expect(vi.mocked(writeWithLock).mock.calls[1]).toEqual([
      context.database,
      { lock: "key share", generation: 7 },
      expect.any(Function),
    ]);
    expect(send.mock.calls[1]).toEqual(["transaction", job, null]);
  },
);

test("the worker starts also when nobody can say whether a run was missed", async () => {
  const failure = new Error("no answer");
  vi.mocked(isMaintenanceDue).mockRejectedValue(failure);
  const error = vi.fn();
  const { send } = await register(15, { error });
  expect(send).toHaveBeenCalledTimes(1);
  expect(error.mock.calls).toEqual([
    ["a missed run was not queued", { queue: "maintenance" }, failure],
  ]);
});

test("a database without its settings ends the start", async () => {
  await expect(register(null)).rejects.toThrow("has no row");
});
