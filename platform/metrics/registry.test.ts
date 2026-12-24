import { beforeEach, describe, expect, test } from "vitest";

import {
  QUEUES,
  RATE_LIMIT_RESOURCES,
  SYNC_TRIGGERS,
  createMetrics,
  metrics,
  type Metrics,
} from "./index";

/** The metrics of architecture §8, with every value that a label may have. */
const EXPECTED: Record<string, { type: string; labels: Record<string, string[]> }> = {
  sync_duration_seconds: {
    type: "histogram",
    labels: { trigger: ["import", "manual", "scheduled", "unhide", "webhook"] },
  },
  sync_failures_total: {
    type: "counter",
    labels: { trigger: ["import", "manual", "scheduled", "unhide", "webhook"] },
  },
  github_requests_total: {
    type: "counter",
    labels: { status: ["2xx", "3xx", "4xx", "5xx", "none"] },
  },
  github_not_modified_ratio: { type: "gauge", labels: {} },
  github_budget_used_ratio: { type: "gauge", labels: { resource: ["graphql", "rest"] } },
  sync_age_seconds_max: { type: "gauge", labels: {} },
  job_queue_depth: {
    type: "gauge",
    labels: {
      queue: [
        "app-enrich",
        "app-sync",
        "app-sync-scheduled",
        "daily-snapshot",
        "installation-reconcile",
        "maintenance",
        "schedule-tick",
        "star-backfill",
      ],
    },
  },
};

let current: Metrics;

beforeEach(() => {
  current = createMetrics();
});

/** The lines of one metric as Prometheus reads them, without comments. */
async function lines(name: string): Promise<string[]> {
  const text = await current.registry.metrics();
  return text.split("\n").filter((line) => line.startsWith(name));
}

describe("the metrics registry", () => {
  test("each metric of architecture §8 exists once, with labels from fixed lists", async () => {
    for (const trigger of SYNC_TRIGGERS) current.syncEnded({ trigger, seconds: 1, isFailed: true });
    for (const status of [200, 304, 404, 500, null]) current.githubRequestEnded(status);
    for (const resource of RATE_LIMIT_RESOURCES) current.setBudgetUsed(resource, 0);
    for (const queue of QUEUES) current.setQueueDepth(queue, 0);
    current.setOldestSyncAge(0);

    const found = await current.registry.getMetricsAsJSON();
    expect(found.map(({ name }) => name).toSorted()).toEqual(Object.keys(EXPECTED).toSorted());

    for (const { name, type, values } of found) {
      const labels: Record<string, string[]> = {};
      for (const [label, value] of values.flatMap((entry) => Object.entries(entry.labels))) {
        if (label === "le") continue; // Bucket limits of the histogram.
        labels[label] = [...new Set([...(labels[label] ?? []), String(value)])].toSorted();
      }
      expect({ name, type, labels }).toEqual({ name, ...EXPECTED[name] });
    }
  });

  test("the process has one registry, and the client's global one stays empty", async () => {
    const { register } = await import("@prometheus-io/client");
    expect(metrics.registry.getMetricsAsArray()).toHaveLength(Object.keys(EXPECTED).length);
    expect(register.getMetricsAsArray()).toEqual([]);
  });

  test("a value that was never measured is missing, not 0", async () => {
    for (const [name, { type }] of Object.entries(EXPECTED)) {
      if (type === "gauge") expect(await lines(name)).toEqual([]);
      else expect(await lines(name)).not.toEqual([]);
    }
  });
});

describe("recording", () => {
  test("a sync counts its duration, and a failed one also as a failure", async () => {
    current.syncEnded({ trigger: "manual", seconds: 12, isFailed: false });
    current.syncEnded({ trigger: "manual", seconds: 4, isFailed: true });

    expect(await lines('sync_duration_seconds_count{trigger="manual"}')).toEqual([
      'sync_duration_seconds_count{trigger="manual"} 2',
    ]);
    expect(await lines('sync_duration_seconds_sum{trigger="manual"}')).toEqual([
      'sync_duration_seconds_sum{trigger="manual"} 16',
    ]);
    expect(await lines('sync_failures_total{trigger="manual"}')).toEqual([
      'sync_failures_total{trigger="manual"} 1',
    ]);
    expect(await lines('sync_failures_total{trigger="webhook"}')).toEqual([
      'sync_failures_total{trigger="webhook"} 0',
    ]);
  });

  test.each([
    [200, "2xx"],
    [299, "2xx"],
    [304, "3xx"],
    [404, "4xx"],
    [503, "5xx"],
    [null, "none"],
    [199, "none"],
    [600, "none"],
  ])("a GitHub answer %s counts as %s", async (status, label) => {
    current.githubRequestEnded(status);
    expect(await lines(`github_requests_total{status="${label}"}`)).toEqual([
      `github_requests_total{status="${label}"} 1`,
    ]);
  });

  test("the 304 ratio is the share of the answers", async () => {
    current.githubRequestEnded(null);
    expect(await lines("github_not_modified_ratio")).toEqual([]);

    for (const status of [304, 304, 304, 200]) current.githubRequestEnded(status);
    expect(await lines("github_not_modified_ratio")).toEqual(["github_not_modified_ratio 0.75"]);
  });

  test("budget, age and queue depth hold the last value", async () => {
    current.setBudgetUsed("graphql", 0.4);
    current.setBudgetUsed("graphql", 0.5);
    current.setOldestSyncAge(900);
    current.setQueueDepth("app-sync", 3);

    expect(await lines('github_budget_used_ratio{resource="graphql"}')).toEqual([
      'github_budget_used_ratio{resource="graphql"} 0.5',
    ]);
    expect(await lines("sync_age_seconds_max")).toEqual(["sync_age_seconds_max 900"]);
    expect(await lines('job_queue_depth{queue="app-sync"}')).toEqual([
      'job_queue_depth{queue="app-sync"} 3',
    ]);
  });

  test("without a visible app there is no oldest age", async () => {
    current.setOldestSyncAge(900);
    current.setOldestSyncAge(null);
    expect(await lines("sync_age_seconds_max")).toEqual([]);
  });

  test("a label outside the lists is refused without being repeated", async () => {
    const outside = "octo-owner/marker-repo" as never;
    const calls = [
      () => current.syncEnded({ trigger: outside, seconds: 1, isFailed: true }),
      () => current.setBudgetUsed(outside, 1),
      () => current.setQueueDepth(outside, 1),
    ];
    for (const call of calls) {
      expect(call).toThrow(RangeError);
      expect(call).not.toThrow(/marker/);
    }
    expect(await current.registry.metrics()).not.toContain("marker");
  });
});
