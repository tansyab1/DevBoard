import { beforeEach, expect, test, vi } from "vitest";
import { createLogger } from "@/platform/logging";
import { createWrites } from "./writes";

let waits: number[];
let lines: string[];
/** Waits this many times, and then the worker stops. */
let mostWaits: number;
let refusals: number;
const options = {
  clock: {
    now: () => 0,
    wait: (ms: number) => {
      if (waits.length === mostWaits) {
        // Then it stays silent, so that tries after the stop fail the test and do not hang it.
        return refusals++ < 5 ? Promise.reject(new Error("stopped")) : new Promise<void>(() => {});
      }
      waits.push(ms / 1_000);
      return Promise.resolve();
    },
  },
  log: createLogger((line) => lines.push(line)),
};
beforeEach(() => {
  [waits, lines, mostWaits, refusals] = [[], [], Infinity, 0];
});

test("the wait before a new try grows to a minute, and a later write waits for its turn", async () => {
  const steps: string[] = [];
  const store = createWrites(options);
  store(() => {
    steps.push("first");
    return steps.length <= 9 ? Promise.reject(new Error("database")) : Promise.resolve();
  });
  store(() => Promise.resolve(void steps.push("second")));

  await vi.waitFor(() => expect(steps).toContain("second"));
  expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60]);
  expect(steps).toEqual([...Array<string>(10).fill("first"), "second"]);
  expect(lines).toHaveLength(9);
});

test("a stop of the worker ends the tries", async () => {
  mostWaits = 2;
  const write = vi.fn(() => Promise.reject(new Error("database")));
  createWrites(options)(write);

  await vi.waitFor(() => expect(lines.join()).toContain("A pause of the sync is lost"));
  expect(write).toHaveBeenCalledTimes(3);
});
