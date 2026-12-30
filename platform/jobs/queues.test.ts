import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { QUEUES } from "@/platform/metrics";
import { JOBS, PRIORITIES, purposeOf, SCHEDULES } from ".";
import { bossSettings, queueSettings } from "./settings";

const DAY = 86_400;
const jobs = Object.values(JOBS);

test("every queue of ADR-0004 is defined once, with its policy and key", () => {
  const adr = readFileSync("docs/architecture/adr/0004-background-jobs.md", "utf8");
  const rows = [...adr.matchAll(/^\| `([\w-]+)` \|[^|]*\| `(\w+)`([^|]*)\|/gm)].map(
    ([, queue, policy, note]) => ({ queue, policy, key: /keyed by `(\w+)`/.exec(note ?? "")?.[1] }),
  );
  expect(rows).toHaveLength(8);
  expect(jobs.map(({ queue, policy, key }) => ({ queue, policy, key }))).toEqual(rows);
  expect(jobs.map(({ queue }) => queue).toSorted()).toEqual([...QUEUES].toSorted());
});

test("no payload holds anything but the internal ID of an app", () => {
  expect(jobs.flatMap(({ fields }) => fields).filter((name) => name !== "appId")).toEqual([]);
});

test("the sync queues end after 5 minutes, and no queue retries", () => {
  for (const job of [JOBS.appSync, JOBS.appSyncScheduled]) {
    expect(job).toMatchObject({ expireInSeconds: 300, deadlineSeconds: 270, workers: 4 });
  }
  expect(JOBS.maintenance).toMatchObject({
    expireInSeconds: 900,
    deadlineSeconds: 870,
    workers: 1,
  });
  // Only a missed day cannot be read later.
  const retried = jobs.filter((job) => job.retryLimit > 0 || job.retryDelaySeconds > 0);
  expect(retried.map((job) => [job.queue, job.retryLimit, job.retryDelaySeconds])).toEqual([
    ["daily-snapshot", 3, 60],
  ]);
});

test("jobs leave after one day, and no queue has a dead-letter queue", () => {
  expect(queueSettings(JOBS.appSync)).toEqual({
    retryLimit: 0,
    retryDelay: 0,
    expireInSeconds: 300,
    deleteAfterSeconds: DAY,
    retentionSeconds: DAY,
  });
});

test("pg-boss changes no schema and keeps no warnings, statistics or instances", () => {
  const off = {
    migrate: false,
    createSchema: false,
    persistWarnings: false,
    persistQueueStats: false,
    registerInstance: false,
    reindex: false,
  };
  expect(bossSettings("web")).toEqual({ ...off, supervise: false, schedule: false });
  expect(bossSettings("worker")).toEqual({
    ...off,
    supervise: true,
    schedule: true,
    maintenanceIntervalSeconds: 3_600,
  });
});

test("priorities and schedules are those of ADR-0004", () => {
  expect(PRIORITIES).toEqual({ manual: 10, webhook: 5, import: 3 });
  expect(SCHEDULES).toEqual({
    "schedule-tick": "* * * * *",
    "daily-snapshot": "10 0 * * *",
    maintenance: "30 3 * * *",
  });
});

test("each priority has a purpose, which decides the share of the budget that pays", () => {
  const purposes = Object.fromEntries(
    Object.entries(PRIORITIES).map(([name, rank]) => [name, purposeOf(rank)]),
  );
  expect(purposes).toEqual({ manual: "manual", webhook: "webhook", import: "import" });
  // Without a priority, a job gets no more than one that DevBoard started itself.
  expect(purposeOf(0)).toBe("webhook");
  expect(new Set(Object.values(PRIORITIES)).size).toBe(Object.keys(PRIORITIES).length);
});
