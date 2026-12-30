import { describe, expect, expectTypeOf, it, test } from "vitest";
import type { components } from "@/platform/http/api-types.gen";
import type { apps, syncPauses } from "@/platform/db/schema";
import { syncErrorState, type Pause, type SyncErrorCode, type SyncFacts } from "./error-state";
import { nextAttempt } from "./retry";

const START = new Date("2026-03-01T12:00:00.000Z");
const MINUTE_MS = 60_000;
/** Minutes after the start of the pause. */
const at = (minutes: number): Date => new Date(START.getTime() + minutes * MINUTE_MS);

const facts = (changes: Partial<SyncFacts> = {}): SyncFacts => ({
  visibility: "visible",
  consecutiveFailures: 0,
  lastErrorCode: null,
  lastSyncedAt: at(-5),
  ...changes,
});
const pause = (changes: Partial<Pause> = {}): Pause => ({
  kind: "outage_partial",
  startedAt: START,
  endedAt: null,
  ...changes,
});
const UNAVAILABLE = { reason: "github_unavailable" };

test("takes the rows of the database, and gives the codes of the API contract", () => {
  expectTypeOf<SyncErrorCode>().toEqualTypeOf<components["schemas"]["SyncErrorCode"]>();
  expectTypeOf<typeof apps.$inferSelect>().toExtend<SyncFacts>();
  expectTypeOf<typeof syncPauses.$inferSelect>().toExtend<Pause>();
});

describe("third failure or access error", () => {
  it.each([
    [0, null, null],
    [1, "github_error", null],
    [2, "github_error", null],
    [3, "github_error", { reason: "github_error" }],
    [20, "timeout", { reason: "timeout" }],
    [1, "access_revoked", { reason: "access_revoked" }],
  ] as const)("%i in a row, last code %s: %j", (consecutiveFailures, lastErrorCode, expected) => {
    expect(syncErrorState(facts({ consecutiveFailures, lastErrorCode }), [], at(0))).toEqual(
      expected,
    );
  });

  // Its code is stored without a failure (S-3), and S1, S5 and S6 show it without this state.
  test("a token with wrong permissions alone is no access error", () => {
    expect(syncErrorState(facts({ lastErrorCode: "connection_error" }), [], at(0))).toBeNull();
  });
});

test("one app with a broken repository reaches the error state after 3 failures", () => {
  let consecutiveFailures = 0;
  const states = [1, 2, 3].map(() => {
    const next = nextAttempt({
      consecutiveFailures,
      end: { kind: "failed", isAppFailure: true },
      endedAt: at(0),
      nextSlot: at(12),
    });
    consecutiveFailures = next?.consecutiveFailures ?? 0;
    return syncErrorState(facts({ consecutiveFailures, lastErrorCode: "github_error" }), [], at(0));
  });
  expect(states).toEqual([null, null, { reason: "github_error" }]);
});

describe("after 30 minutes of outage_partial every visible app is in the error state, at 29 minutes none", () => {
  const APPS = [
    facts(),
    facts({ consecutiveFailures: 2, lastErrorCode: "timeout" }),
    facts({ lastSyncedAt: null }),
  ];
  const statesAt = (now: Date, pauses: readonly Pause[] = [pause()]) =>
    APPS.map((app) => syncErrorState(app, pauses, now));

  test("while it lasts", () => {
    expect(statesAt(at(29))).toEqual([null, null, null]);
    expect(statesAt(new Date(at(30).getTime() - 1))).toEqual([null, null, null]);
    expect(statesAt(at(30))).toEqual([UNAVAILABLE, UNAVAILABLE, UNAVAILABLE]);
    expect(statesAt(at(300))).toEqual([UNAVAILABLE, UNAVAILABLE, UNAVAILABLE]);
  });

  test("its reason goes before the code of an earlier failure", () => {
    const app = facts({ consecutiveFailures: 3, lastErrorCode: "github_error" });
    expect(syncErrorState(app, [pause()], at(30))).toEqual(UNAVAILABLE);
  });

  test("a hidden app is not synced, so the outage says nothing about it", () => {
    expect(syncErrorState(facts({ visibility: "hidden" }), [pause()], at(30))).toBeNull();
  });

  test("after the pause each app keeps it until its next successful sync", () => {
    const ended = [pause({ endedAt: at(40) })];
    expect(syncErrorState(facts(), ended, at(41))).toEqual(UNAVAILABLE);
    expect(syncErrorState(facts({ lastSyncedAt: at(41) }), ended, at(42))).toBeNull();
  });

  test("a sync that started in the 30th minute or later ends it", () => {
    const ended = [pause({ endedAt: at(30) })];
    const syncedAt = (lastSyncedAt: Date) => syncErrorState(facts({ lastSyncedAt }), ended, at(31));
    expect(syncedAt(new Date(at(30).getTime() - 1))).toEqual(UNAVAILABLE);
    expect(syncedAt(at(30))).toBeNull();
  });

  test("an app that is added after the pause is not synced yet, and has no error", () => {
    const app = facts({ lastSyncedAt: null });
    expect(syncErrorState(app, [pause({ endedAt: at(40) })], at(41))).toBeNull();
  });

  test("a pause that ended before its 30th minute sets nothing, however long ago it was", () => {
    expect(statesAt(at(500), [pause({ endedAt: at(29) })])).toEqual([null, null, null]);
  });

  test("a new short pause does not hide the long one before it, in any order", () => {
    const pauses = [pause({ endedAt: at(40) }), pause({ startedAt: at(41) })];
    expect(syncErrorState(facts(), pauses, at(42))).toEqual(UNAVAILABLE);
    expect(syncErrorState(facts(), pauses.toReversed(), at(42))).toEqual(UNAVAILABLE);
  });
});

test.each(["rate_limit", "worker_stop"] as const)("%s never sets it", (kind) => {
  expect(syncErrorState(facts(), [pause({ kind })], at(600))).toBeNull();
});

test("a full outage never sets it", () => {
  for (const endedAt of [null, at(31)]) {
    expect(syncErrorState(facts(), [pause({ kind: "outage", endedAt })], at(600))).toBeNull();
  }
});
