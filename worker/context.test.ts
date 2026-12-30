import { expect, test } from "vitest";
import { systemClock } from "./context";

const never = new AbortController().signal;

test("the time only goes up while it waits", async () => {
  const before = systemClock.now();
  await systemClock.wait(5, never);
  // A timer may be up to a millisecond early.
  expect(systemClock.now() - before).toBeGreaterThanOrEqual(4);
});

test("a wait ends with the signal", async () => {
  const stopping = new AbortController();
  const waiting = systemClock.wait(3_600_000, stopping.signal);
  stopping.abort();
  await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
});
