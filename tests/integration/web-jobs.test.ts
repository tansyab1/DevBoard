import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JOBS, webJobs } from "@/platform/jobs";
import { JobDatabaseError } from "@/platform/jobs/boss-database";
import { startJobs } from "@/platform/jobs/start";
import type * as StartModule from "@/platform/jobs/start";
import { activeInstance, jobRows, queue } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";

vi.mock("@/platform/jobs/start", async (importOriginal) => {
  const original = await importOriginal<typeof StartModule>();
  return { ...original, startJobs: vi.fn(original.startJobs) };
});

const APP_ID = "00000000-0000-4000-8000-000000000000";

const postgres = setupPostgres();
let database: TestDatabase;

beforeEach(async () => {
  database = await activeInstance(postgres);
  vi.mocked(startJobs).mockClear();
});
afterEach(async () => {
  await (await webJobs(database.app)).stop({ timeoutMs: 1_000 });
});

test("pg-boss starts once for a pool, and a job can be queued without a worker", async () => {
  const { app } = database;

  const all = await Promise.all(Array.from({ length: 20 }, () => webJobs(app)));

  expect(new Set(all).size).toBe(1);
  expect(await webJobs(app)).toBe(all[0]);
  expect(startJobs).toHaveBeenCalledTimes(1);
  expect(startJobs).toHaveBeenCalledWith({ pool: app.$client, process: "web" });
  await queue(await webJobs(app), app, APP_ID);
  expect(await jobRows(app, JOBS.appSync.queue)).toHaveLength(1);
});

test("a start that fails is stopped, and the next call starts again", async () => {
  const { app, owner } = database;
  await owner.execute(sql`revoke update on pgboss.queue from devboard_app`);
  const { startJobs: start } = await vi.importActual<typeof StartModule>("@/platform/jobs/start");
  const stop = vi.fn();
  vi.mocked(startJobs).mockImplementationOnce(async (options) => {
    const jobs = await start(options);
    return { ...jobs, stop: () => jobs.stop().finally(stop) };
  });

  await expect(webJobs(app)).rejects.toThrow(JobDatabaseError);
  // Its timers would go on beside those of the next start.
  expect(stop).toHaveBeenCalledOnce();

  await owner.execute(sql`grant update on pgboss.queue to devboard_app`);
  await webJobs(app);
  expect(startJobs).toHaveBeenCalledTimes(2);
});
