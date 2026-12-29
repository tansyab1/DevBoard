import { beforeEach, expect, test } from "vitest";
import { z } from "zod";
import type { Database } from "@/platform/db";
import { createLogger } from "@/platform/logging";
import type { Breaker, GithubRequest } from "../gateway";
import { createBreaker } from ".";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const PAUSE_MS = 30_000;
/** Seconds after `NOW`. */
const at = (seconds: number) => new Date(NOW + seconds * 1_000);

/** The wall clock, in seconds after `NOW`. */
let time: number;
let isAnswered: boolean;
let rows: unknown[][];
let endWait: () => void;

beforeEach(() => {
  [time, isAnswered, rows] = [0, false, []];
});

const store = (...row: unknown[]) => Promise.resolve(void rows.push(row));
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
const breaker = (): Breaker =>
  createBreaker({
    database: {} as Database,
    clock: {
      now: () => at(time).getTime(),
      wait: (ms) =>
        new Promise((resolve) => {
          if (ms === PAUSE_MS) endWait = resolve;
        }),
    },
    random: () => 0,
    log: createLogger(() => {}),
    onResume: () => {},
    pauses: {
      started: (_kind, startedAt) => store("started", startedAt),
      becamePartial: () => store("becamePartial"),
      ended: (_kind, endedAt) => store("ended", endedAt),
    },
    probe: {
      apps: () => Promise.resolve([]),
      ask: () => Promise.resolve(isAnswered),
      askRateLimit: () => Promise.resolve(false),
    },
  });
const request: GithubRequest = {
  route: "GET /installation/repositories",
  purpose: "reconcile",
  schema: z.unknown(),
};

/** One pause from the failure to the first answer, both by the wall clock. */
async function pauseFor(target: Breaker, failedAt: number, testedAt: number, endedAt: number) {
  isAnswered = false;
  time = testedAt;
  await expect(target.test({ request, failedAt: at(failedAt).getTime() })).resolves.toBe("open");
  await settled();
  isAnswered = true;
  time = endedAt;
  endWait();
  await settled();
}

test("rows do not overlap, although a request had left before the last pause was over", async () => {
  const target = breaker();
  await pauseFor(target, 0, 1, 30);
  await pauseFor(target, 20, 35, 65);
  expect(rows).toEqual([
    ["started", at(0)],
    ["ended", at(30)],
    ["started", at(30)],
    ["ended", at(65)],
  ]);
});

test("a row never ends before it starts", async () => {
  await pauseFor(breaker(), 0, 1, -3_600);
  expect(rows).toEqual([
    ["started", at(0)],
    ["ended", at(0)],
  ]);
});

test("after a clock was set back, a new pause keeps its own times and its length", async () => {
  const target = breaker();
  await pauseFor(target, 0, 1, 30);
  await pauseFor(target, -3_600, -3_599, -3_569);
  expect(rows.slice(2)).toEqual([
    ["started", at(-3_600)],
    ["ended", at(-3_569)],
  ]);
});
