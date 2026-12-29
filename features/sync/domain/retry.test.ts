import { describe, expect, it, test } from "vitest";
import { nextAttempt, queueFor, type SyncEnd } from "./retry";

const ENDED_AT = new Date("2026-03-01T12:00:00.000Z");
const MINUTE_MS = 60_000;
const minutes = (count: number): Date => new Date(ENDED_AT.getTime() + count * MINUTE_MS);
/** Later than every step. */
const FAR_SLOT = minutes(12);
/** The breaker is closed: GitHub answered the failed request itself, or a request of its test. */
const COUNTED: SyncEnd = { kind: "failed", isAppFailure: true };

const after = (consecutiveFailures: number, end: SyncEnd, nextSlot = FAR_SLOT) =>
  nextAttempt({ consecutiveFailures, end, endedAt: ENDED_AT, nextSlot });

describe("1, 2, 4 and 8 minutes, then once per slot", () => {
  const STEPS = [1, 2, 4, 8];
  const COUNTS = Array.from({ length: 20 }, (_, i) => i + 1);

  it.each(COUNTS.map((count) => [count, STEPS[count - 1] ?? "slot"] as const))(
    "failure %i in a row: %s",
    (count, expected) => {
      expect(after(count - 1, COUNTED)).toEqual({
        consecutiveFailures: count,
        nextSyncAt: expected === "slot" ? FAR_SLOT : minutes(expected),
      });
    },
  );

  test("a success sets the count to 0 and waits for the slot", () => {
    for (const failures of [0, 1, 4, 20]) {
      expect(after(failures, { kind: "succeeded" })).toEqual({
        consecutiveFailures: 0,
        nextSyncAt: FAR_SLOT,
      });
    }
  });
});

test.each([
  // failure, minutes to the slot, minutes to the next attempt
  [1, 0.5, 0.5],
  [1, 1, 1],
  [2, 1.5, 1.5],
  [3, 3, 3],
  [4, 7, 7],
  [4, 9, 8],
  [5, 0.5, 0.5],
])("never later than the slot: failure %i, slot in %d min", (failure, slot, expected) => {
  expect(after(failure - 1, COUNTED, minutes(slot))).toEqual({
    consecutiveFailures: failure,
    nextSyncAt: minutes(expected),
  });
});

test("a failure counts only after the test got an answer", () => {
  expect(after(2, { kind: "failed", isAppFailure: false })).toBeNull();
  expect(after(2, COUNTED)).toMatchObject({ consecutiveFailures: 3 });
});

test("a sync that a pause ends counts as no failure and no attempt", () => {
  for (const failures of [0, 1, 4, 20]) {
    expect(after(failures, { kind: "paused" })).toBeNull();
  }
});

test.each(["no_room", "no_token"] as const)(
  "%s: no failure, and the app waits for its slot",
  (kind) => {
    for (const failures of [0, 2, 7]) {
      expect(after(failures, { kind })).toEqual({
        consecutiveFailures: failures,
        nextSyncAt: FAR_SLOT,
      });
    }
  },
);

test("failures 1 to 4 go to app-sync, later ones to app-sync-scheduled", () => {
  expect([1, 2, 3, 4].map(queueFor)).toEqual(Array(4).fill("app-sync"));
  expect([5, 6, 20].map(queueFor)).toEqual(Array(3).fill("app-sync-scheduled"));
});

test("an app without a failure goes to app-sync-scheduled", () => {
  expect(queueFor(0)).toBe("app-sync-scheduled");
});
