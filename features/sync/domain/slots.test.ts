import { describe, expect, test } from "vitest";
import { dueAfterChange, isDue, isSlotReached, nextSlot, slotOfApp, syncPeriodMs } from "./slots";

const MINUTE = 60_000;
/** A multiple of every period, so each period starts here. */
const START = Date.UTC(2026, 0, 5);
const at = (minutes: number) => new Date(START + minutes * MINUTE);
const minutesOf = (date: Date) => (date.getTime() - START) / MINUTE;
const range = (length: number) => Array.from({ length }, (_, index) => index);
const INTERVALS = [5, 10, 15] as const;

test("the period is 80% of the interval", () => {
  expect(INTERVALS.map((minutes) => syncPeriodMs(minutes) / MINUTE)).toEqual([4, 8, 12]);
});

test.each([1, 2, 5, 50, 100, 200])("slots spread the apps: %i", (apps) => {
  for (const first of [0, 1, 977]) {
    const slots = range(apps).map((index) => slotOfApp(first + index));
    expect(slots.every((slot) => slot >= 0 && slot < 1)).toBe(true);
    // The longest time without an app is less than twice what an even spread has.
    const sorted = slots.toSorted((a, b) => a - b);
    const gaps = sorted.map((slot, index) => (sorted[index + 1] ?? (sorted[0] ?? 0) + 1) - slot);
    expect(Math.max(...gaps) * apps).toBeLessThan(2);
  }
});

describe("the next slot", () => {
  const next = (more: Partial<Parameters<typeof nextSlot>[0]> = {}) =>
    minutesOf(
      nextSlot({ syncSlot: 0.5, intervalMinutes: 15, startedAt: at(6), endedAt: at(7), ...more }),
    );

  test("is the first one after the end of the sync", () => {
    expect(next({ startedAt: at(4), endedAt: at(5) })).toBe(6);
    expect(next({ syncSlot: 0, startedAt: at(4), endedAt: at(5) })).toBe(12);
    // Exactly at the slot, it is the one after.
    expect(next({ startedAt: at(6), endedAt: at(6) })).toBe(18);
    expect(next({ startedAt: at(5.9), endedAt: new Date(at(6).getTime() - 1) })).toBe(6);
  });

  test("is never later than one period after the start", () => {
    expect(next({ startedAt: at(5), endedAt: at(7) })).toBe(17);
    expect(next({ startedAt: at(5), endedAt: at(30) })).toBe(17);
  });

  test("stays the same time of the period, whatever happened before", () => {
    let start = at(6);
    for (const sync of range(100)) {
      const wait = (sync % 3) * 0.4;
      start = nextSlot({
        syncSlot: 0.123,
        intervalMinutes: 5,
        startedAt: new Date(start.getTime() + wait * MINUTE),
        endedAt: new Date(start.getTime() + (wait + 0.1) * MINUTE),
      });
      if (sync > 0) expect((minutesOf(start) + 1e-6) % 4).toBeCloseTo(0.492, 3);
    }
  });

  test("a clock that is set back during the sync gives a time within one period", () => {
    expect(next({ startedAt: at(60), endedAt: at(1) })).toBe(6);
  });
});

describe("due", () => {
  const due = (nextSyncAt: Date) => isDue({ nextSyncAt, intervalMinutes: 15, now: at(20) });

  test("from the stored time on", () => {
    expect([at(19), at(20), at(20.01), at(32)].map(due)).toEqual([true, true, false, false]);
  });

  test("a time that is more than one period away is from a clock that was set back", () => {
    expect([at(32.01), at(80)].map(due)).toEqual([true, true]);
  });
});

test("the slot is reached once it lies between the stored time and now", () => {
  const reached = (from: number, now: number) =>
    isSlotReached({ syncSlot: 0.5, intervalMinutes: 15, nextSyncAt: at(from), now: at(now) });
  // The slots are 6, 18, 30, ...
  expect(reached(6, 6)).toBe(true);
  expect(reached(6, 6.5)).toBe(true);
  expect(reached(5, 5.9)).toBe(false);
  expect(reached(5, 6)).toBe(true);
  expect(reached(6.1, 17)).toBe(false);
  expect(reached(6.1, 40)).toBe(true);
  // The clock was set back. The slot after now is then the next one.
  expect(reached(40, 7)).toBe(false);
});

describe("a changed interval recalculates all due times", () => {
  /** 200 healthy apps in the normal run of an interval, at the minute 1000. */
  function running(oldMinutes: number) {
    const now = at(1000);
    return range(200).map((number) => {
      const syncSlot = slotOfApp(number);
      const slot = { syncSlot, intervalMinutes: oldMinutes, startedAt: now, endedAt: now };
      const nextSyncAt = nextSlot(slot);
      const startedAt = new Date(nextSyncAt.getTime() - syncPeriodMs(oldMinutes));
      return { syncSlot, nextSyncAt, startedAt, consecutiveFailures: 0 };
    });
  }

  const changes = INTERVALS.flatMap((from) =>
    INTERVALS.filter((to) => to !== from).map((to) => [from, to] as const),
  );

  test.each(changes)("from %i to %i minutes", (from, to) => {
    const period = syncPeriodMs(to) / MINUTE;
    const before = running(from);
    const after = before.map((app) => dueAfterChange(app, { intervalMinutes: to, now: at(1000) }));
    const waits = after.map((date) => minutesOf(date) - 1000);
    expect(Math.min(...waits)).toBeGreaterThan(0);
    expect(Math.max(...waits)).toBeLessThanOrEqual(period);
    // They do not fall due together: no minute has more than three times its share.
    const share = 200 / period;
    const perMinute = range(period).map(
      (minute) => waits.filter((wait) => Math.ceil(wait) === minute + 1).length,
    );
    expect(Math.max(...perMinute)).toBeLessThanOrEqual(3 * share);
    // Nobody gets older than one of the two periods.
    const ages = after.map(
      (due, index) => minutesOf(due) - minutesOf(before[index]?.startedAt ?? at(0)),
    );
    expect(Math.max(...ages)).toBeLessThanOrEqual(12);
  });

  const change = (more: Partial<Parameters<typeof dueAfterChange>[0]>, intervalMinutes = 5) =>
    minutesOf(
      dueAfterChange(
        {
          syncSlot: 0.5,
          nextSyncAt: at(1005),
          startedAt: at(993),
          consecutiveFailures: 0,
          ...more,
        },
        { intervalMinutes, now: at(1000) },
      ),
    );

  test("the next slot, never later than one period after the last start", () => {
    // The slots of 4 minutes are 1002, 1006, ..., and those of 12 minutes 1002, 1014, ...
    expect(change({})).toBe(1002);
    expect(change({ syncSlot: 0.75 })).toBe(1003);
    expect(change({ startedAt: at(997), syncSlot: 0.75, nextSyncAt: at(1009) })).toBe(1001);
    expect(change({ startedAt: at(999), syncSlot: 0, nextSyncAt: at(1003) }, 15)).toBe(1008);
    expect(change({ startedAt: at(990), syncSlot: 0.9, nextSyncAt: at(1001) }, 15)).toBe(1002);
  });

  test("an app that is overdue by the new period keeps an earlier time", () => {
    expect(change({ nextSyncAt: at(1001) })).toBe(1001);
    expect(change({ nextSyncAt: at(998) })).toBe(998);
  });

  test("an app that was never synced stays due", () => {
    expect(change({ startedAt: null, nextSyncAt: at(990) })).toBe(990);
    expect(change({ startedAt: null, nextSyncAt: at(1009) })).toBe(1002);
  });

  test.each([1, 2, 3, 4])("the attempt after failure %i stays before the slot", (failures) => {
    const failing = { consecutiveFailures: failures, startedAt: at(999), nextSyncAt: at(1000.5) };
    expect(change(failing, 15)).toBe(1000.5);
    expect(change({ ...failing, nextSyncAt: at(1009) })).toBe(1002);
  });

  test("after failure 5 only the slot counts", () => {
    const failing = { consecutiveFailures: 5, startedAt: at(999), nextSyncAt: at(1000.5) };
    expect(change(failing, 15)).toBe(1002);
  });

  test("a due time that a clock was set back from is moved to the slot", () => {
    expect(change({ startedAt: at(1090), nextSyncAt: at(1100) })).toBe(1002);
  });
});
