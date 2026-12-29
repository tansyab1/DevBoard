import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { createLogger } from "@/platform/logging";
import { QUEUES, RATE_LIMIT_RESOURCES, SYNC_TRIGGERS } from "@/platform/metrics";
import type { WorkerContext } from "./context";
import { startHealthServer } from "./health";
import { startMetrics } from "./metrics";

const MARKER = "MARKER-acme-secret-repo";
/** Architecture §8, with every label and its list. `le` holds the limits of the histogram. */
const EXPECTED: Record<string, Record<string, readonly string[]>> = {
  sync_duration_seconds: { trigger: SYNC_TRIGGERS },
  sync_failures_total: { trigger: SYNC_TRIGGERS },
  github_requests_total: { status: ["2xx", "3xx", "4xx", "5xx", "none"] },
  github_not_modified_ratio: {},
  github_budget_used_ratio: { resource: RATE_LIMIT_RESOURCES },
  sync_age_seconds_max: {},
  job_queue_depth: { queue: QUEUES },
};

/** The answers of the database: the age, the budgets and the queues. */
const execute = vi.fn();
const lines: string[] = [];
const context = {
  database: { execute },
  log: createLogger((line) => lines.push(line)),
} as unknown as WorkerContext;

const HOUR_LEFT = { resource: "rest", ratio: 0.25 };
const answers = (age: number | null, budgets: object[] = [HOUR_LEFT], queues: object[] = []) => {
  for (const rows of [[{ age }], budgets, queues]) execute.mockResolvedValueOnce({ rows });
};

beforeEach(() => {
  execute.mockReset();
  lines.length = 0;
});

async function serve() {
  const server = await startHealthServer({ environment: "test", port: 0, health: () => "ok" });
  onTestFinished(() => server.close());
  return (method = "GET", path = "/metrics") =>
    fetch(`http://127.0.0.1:${server.port}${path}`, { method });
}
async function working() {
  const ask = await serve();
  const stop = await startMetrics(context);
  onTestFinished(() => stop());
  return { ask, stop };
}
const linesOf = (text: string, name: string) =>
  text.split("\n").filter((line) => line.startsWith(name));

test("each metric of architecture §8 exists, and no other one", async () => {
  const { ask } = await working();
  answers(1);
  const answer = await ask();
  expect(answer.status).toBe(200);
  expect(answer.headers.get("content-type")).toMatch(/^text\/plain; version=0\.0\.4/);
  expect(answer.headers.get("cache-control")).toBe("no-store");
  expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
  const text = await answer.text();
  expect([...text.matchAll(/^# TYPE (\S+)/gm)].map(([, name]) => name).toSorted()).toEqual(
    Object.keys(EXPECTED).toSorted(),
  );
});

test("labels come from fixed lists", async () => {
  const { ask } = await working();
  answers(
    1,
    [HOUR_LEFT, { resource: "graphql", ratio: 0 }],
    [...QUEUES, "__pgboss__send-it", MARKER].map((name) => ({ name, jobs: 2 })),
  );
  const text = await (await ask()).text();
  expect(text).not.toContain(MARKER);
  const used = [...text.matchAll(/^(\w+?)(?:_bucket|_sum|_count)?\{(.+)\} /gm)];
  expect(used.length).toBeGreaterThan(0);
  for (const [, name = "", labels = ""] of used) {
    for (const [, label = "", value = ""] of labels.matchAll(/(\w+)="([^"]*)"/g)) {
      if (label === "le") expect(value).toMatch(/^(\d+|\+Inf)$/);
      else expect(EXPECTED[name]?.[label], `${name} ${label}`).toContain(value);
    }
  }
  expect(linesOf(text, "job_queue_depth{")).toHaveLength(QUEUES.length);
});

test("each question measures anew, and what is gone has no value", async () => {
  const { ask } = await working();
  answers(90, [HOUR_LEFT], [{ name: "app-sync", jobs: 3 }]);
  const first = await (await ask()).text();
  expect(linesOf(first, "sync_age_seconds_max")).toEqual(["sync_age_seconds_max 90"]);
  expect(linesOf(first, "github_budget_used_ratio")).toEqual([
    'github_budget_used_ratio{resource="rest"} 0.25',
  ]);
  expect(linesOf(first, "job_queue_depth")).toContain('job_queue_depth{queue="app-sync"} 3');

  answers(null, []);
  const second = await (await ask()).text();
  expect(linesOf(second, "sync_age_seconds_max")).toEqual([]);
  expect(linesOf(second, "github_budget_used_ratio")).toEqual([]);
  expect(linesOf(second, "job_queue_depth")).toContain('job_queue_depth{queue="app-sync"} 0');
});

test("questions at the same time read the database once", async () => {
  const { ask } = await working();
  const age = Promise.withResolvers<{ rows: object[] }>();
  execute.mockReturnValueOnce(age.promise);
  const both = Promise.all([ask(), ask()]);
  // The second one has arrived as well when a later question has its answer.
  await vi.waitUntil(() => execute.mock.calls.length > 0);
  expect((await ask("GET", "/healthz")).status).toBe(200);
  for (const rows of [[], []]) execute.mockResolvedValueOnce({ rows });
  age.resolve({ rows: [{ age: 1 }] });
  expect((await both).map(({ status }) => status)).toEqual([200, 200]);
  expect(execute).toHaveBeenCalledTimes(3);
});

test("without the database it is a bare 503, never an old value, and the next question tries again", async () => {
  const { ask } = await working();
  execute.mockRejectedValueOnce(new Error(MARKER));
  const answer = await ask();
  expect(answer.status).toBe(503);
  expect(await answer.text()).toBe("");
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain("the metrics are not measured");
  expect(lines[0]).not.toContain(MARKER);
  answers(1);
  expect((await ask()).status).toBe(200);
});

test("another method gets a bare 405 and measures nothing", async () => {
  const { ask } = await working();
  const answer = await ask("POST");
  expect([answer.status, answer.headers.get("allow"), await answer.text()]).toEqual([
    405,
    "GET",
    "",
  ]);
  expect(execute).not.toHaveBeenCalled();
});

test("a standby and a worker that has stopped have none", async () => {
  const ask = await serve();
  expect((await ask()).status).toBe(404);
  const stop = await startMetrics(context);
  await stop();
  expect((await ask()).status).toBe(404);
  expect(execute).not.toHaveBeenCalled();
});

test("the stop of an old part leaves the new one", async () => {
  const { ask, stop } = await working();
  const stopNew = await startMetrics(context);
  onTestFinished(() => stopNew());
  await stop();
  answers(1);
  expect((await ask()).status).toBe(200);
});
