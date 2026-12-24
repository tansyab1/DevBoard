import { expect, test } from "vitest";
import { createTickClock } from "./tick-clock";

const MINUTE = 60_000;

test("it is late when no tick has finished for 3 minutes", () => {
  let now = 5 * MINUTE;
  const ticks = createTickClock(() => now);

  ticks.begin();
  now += 3 * MINUTE - 1;
  expect(ticks.isLate()).toBe(false);
  now += 1;
  expect(ticks.isLate()).toBe(true);

  ticks.finished();
  expect(ticks.isLate()).toBe(false);
  now += 3 * MINUTE;
  expect(ticks.isLate()).toBe(true);
});

test("a worker that has no lock yet is never late", () => {
  let now = 0;
  const ticks = createTickClock(() => now);
  now += 60 * MINUTE;
  expect(ticks.isLate()).toBe(false);
});
