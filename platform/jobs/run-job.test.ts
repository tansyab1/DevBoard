import { afterEach, expect, test, vi } from "vitest";
import { createLogger } from "@/platform/logging";
import { JOBS, type JobContext, type JobFailure } from ".";
import { runJob } from "./run-job";

const APP = { appId: "7b0f1c2e-8f5a-4c1b-9d3e-2a6f4b8c0d1e" };
const SECOND = 1_000;

afterEach(() => vi.useRealTimers());

function execute(
  run: (context: JobContext) => Promise<void>,
  close = vi.fn(() => Promise.resolve()),
) {
  vi.useFakeTimers();
  const lines: string[] = [];
  const stopping = new AbortController();
  const ended = runJob({
    handler: JOBS.appSync.handledBy((_payload, context) => run(context)),
    job: { id: "job-1", data: APP, signal: stopping.signal },
    log: createLogger((line) => lines.push(line)),
    close,
  }).then(
    () => "completed",
    (error: JobFailure) => error.code,
  );
  return { ended, close, lines, stopping };
}

const forever = () => new Promise<void>(() => {});

test("a sync gets its signal after 270 seconds and is closed after 285, before pg-boss does", async () => {
  let signal: AbortSignal | undefined;
  const { close, lines } = execute((context) => {
    signal = context.signal;
    return forever();
  });
  await vi.advanceTimersByTimeAsync(269 * SECOND);
  expect(signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(SECOND);
  expect(signal?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(14 * SECOND);
  expect(close).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(SECOND);
  expect(close).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ code: "timeout", id: "job-1" }),
  );
  expect(lines).toHaveLength(1);
});

test("a close that fails is logged and stops nothing", async () => {
  const failing = vi.fn(() => Promise.reject(new Error("marker")));
  const { lines } = execute(forever, failing);
  await vi.advanceTimersByTimeAsync(285 * SECOND);
  expect(lines).toHaveLength(2);
  expect(lines.join("")).not.toContain("marker");
});

test("a job that ends in time leaves no timer behind", async () => {
  const { ended, close, lines } = execute(() => Promise.resolve());
  expect(await ended).toBe("completed");
  expect(vi.getTimerCount()).toBe(0);
  expect(close).not.toHaveBeenCalled();
  expect(lines).toEqual([]);
});

test("a job that a stop ends has the code worker_stopped", async () => {
  const { ended, stopping } = execute(async ({ signal }) => {
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    signal.throwIfAborted();
  });
  stopping.abort();
  expect(await ended).toBe("worker_stopped");
});
