import { beforeEach, describe, expect, test, vi } from "vitest";
import { createLogger } from "@/platform/logging";
import type { Outcome, Purpose, RequestInfo, Reservation } from "../gateway";
import { createBudgetOn } from "./budget";
import type { LimitRow } from "./shares";
import type { Change, ChangeOptions, LimitStore } from "./store";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LIMIT = 5_000;
const ALL = LIMIT / 2;

type Granted = Extract<Reservation, { isGranted: true }>;
type Refused = Extract<Reservation, { isGranted: false }>;
type Resource = RequestInfo["resource"];

let time: number;
let waits: readonly { readonly due: number; readonly resolve: () => void }[];
let rows: Partial<Record<Resource, LimitRow>>;
let generation: number;
let isDeleted: boolean;
let storeFails: boolean;
let events: unknown[];
let lines: string[];
/** The rows of `sync_pauses`. */
let recorded: { kind: string; startedAt: number; endedAt?: number }[];
let onResume: ReturnType<typeof vi.fn<() => void>>;

const clock = {
  now: () => time,
  wait: (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const entry = { due: time + ms, resolve };
      waits = [...waits, entry];
      signal?.addEventListener("abort", () => {
        waits = waits.filter((other) => other !== entry);
        reject(signal.reason as Error);
      });
    }),
};
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Moves the time from one timer to the next. */
async function pass(ms: number): Promise<void> {
  const end = time + ms;
  await flush();
  for (;;) {
    const next = Math.min(...waits.map(({ due }) => due));
    if (next > end) break;
    time = Math.max(time, next);
    const ready = waits.filter(({ due }) => due <= time);
    waits = waits.filter(({ due }) => due > time);
    for (const { resolve } of ready) resolve();
    await flush();
  }
  time = end;
}

/** Like `rate_limit_state`, one change after the other. */
const memoryStore: LimitStore = {
  generation: () => Promise.resolve(generation),
  change: <T>({ resource, first, ...options }: ChangeOptions, change: Change<T>) => {
    if (storeFails) return Promise.reject(new Error("the database is out"));
    if (isDeleted) return Promise.resolve({ outcome: "refused", reason: "unconfigured" });
    if (options.generation !== generation) {
      return Promise.resolve({ outcome: "refused", reason: "old_generation" });
    }
    const blockedUntil = Math.max(0, ...Object.values(rows).map((row) => row.blockedUntil));
    const { row, value } = change(rows[resource] ?? first, blockedUntil);
    rows = { ...rows, [resource]: row };
    return Promise.resolve({ outcome: "written", value });
  },
};

const newBudget = () =>
  createBudgetOn({
    clock,
    onResume,
    log: createLogger((line) => lines.push(line)),
    pauses: {
      started: (kind, startedAt) => {
        recorded.push({ kind, startedAt: startedAt.getTime() });
        return Promise.resolve();
      },
      becamePartial: () => Promise.resolve(),
      ended: (_kind, endedAt) => {
        const last = recorded.at(-1);
        if (last) last.endedAt = endedAt.getTime();
        return Promise.resolve();
      },
    },
    store: memoryStore,
    record: (event, atGeneration) => {
      events.push({ event, generation: atGeneration });
      return Promise.resolve();
    },
  });
let budget: ReturnType<typeof newBudget>;

const request = (purpose: Purpose, more: Partial<RequestInfo> = {}): RequestInfo => ({
  purpose,
  resource: "rest",
  cost: 1,
  repository: undefined,
  ...more,
});
/** Reserves, and lets the time pass that the pace needs. */
async function reserve(purpose: Purpose, more?: Partial<RequestInfo>): Promise<Reservation> {
  const reservation = budget.reserve(request(purpose, more));
  let hasEnded = false;
  void reservation.catch(() => {}).finally(() => (hasEnded = true));
  await flush();
  for (let step = 0; !hasEnded && step < 100; step++) await pass(100);
  return reservation;
}
const granted = (reservation: Reservation): Granted => {
  if (!reservation.isGranted) throw new Error(`refused: ${reservation.reason}`);
  return reservation;
};
const refused = (reservation: Reservation): Refused => {
  if (reservation.isGranted) throw new Error("granted");
  return reservation;
};

const answer = (more: Partial<Extract<Outcome, { isSent: true }>> = {}): Outcome => ({
  isSent: true,
  status: 200,
  numbers: null,
  hit: null,
  ...more,
});
const secondary = (retryAt: number | null): Outcome =>
  answer({ status: 403, hit: { kind: "secondary", retryAt } });
const numbers = (used: number, limit = LIMIT, resetAt = NOW + HOUR) => ({
  numbers: { limit, used, remaining: limit - used, resetAt },
});

/** Sends until there is no room, and says how many left. */
async function sendAll(purpose: Purpose, atMost = Infinity): Promise<number> {
  for (let sent = 0; sent < atMost; sent++) {
    const reservation = await reserve(purpose);
    if (!reservation.isGranted) return sent;
    await reservation.settle(answer());
  }
  return atMost;
}
const restRow = (more: Partial<LimitRow> = {}): LimitRow => ({
  limit: LIMIT,
  used: 0,
  resetAt: NOW + HOUR,
  blockedUntil: 0,
  scheduledTokens: 60,
  starTokens: 25 / 3,
  refilledAt: NOW,
  ...more,
});
const used = () => rows.rest?.used;

beforeEach(() => {
  time = NOW;
  [waits, rows, generation, isDeleted, storeFails] = [[], {}, 1, false, false];
  [events, lines, recorded] = [[], [], []];
  onResume = vi.fn<() => void>();
  budget = newBudget();
});

describe("the shares of ADR-0005", () => {
  test("never above 50%", async () => {
    const purposes: Purpose[] = ["scheduled", "manual", "webhook", "import", "star_history"];
    purposes.push("enrich", "reconcile", "probe", "revoke");
    let sent = 0;
    while (time < NOW + HOUR - MINUTE) {
      for (const purpose of purposes) sent += await sendAll(purpose, 40);
      await pass(20 * SECOND);
    }
    expect(sent).toBeLessThanOrEqual(ALL);
    // Nearly all of it can be used.
    expect(sent).toBeGreaterThan(ALL - 100);
  });

  test("scheduled share is protected", async () => {
    rows = { rest: restRow() };
    const others = await sendAll("manual", 3_000);
    // 50% without the 36% that are still to be released, and the 1.2% in the bucket.
    expect(others).toBeGreaterThanOrEqual(640);
    expect(others).toBeLessThan(700);

    let scheduled = 0;
    while (time < NOW + HOUR - 5 * SECOND) {
      scheduled += await sendAll("scheduled", 100);
      await sendAll("manual", 100);
      await pass(5 * SECOND);
    }
    expect(scheduled).toBeGreaterThan(LIMIT * 0.36 - 10);
    expect(used()).toBeLessThanOrEqual(ALL);
  });

  test("a 304 gives the token back", async () => {
    rows = { rest: restRow() };
    const reservation = granted(await reserve("scheduled"));
    expect(rows.rest).toMatchObject({ used: 1, scheduledTokens: 59 });
    await reservation.settle(answer({ status: 304 }));
    expect(rows.rest).toMatchObject({ used: 0, scheduledTokens: 60 });
  });

  // The reserve is 60 tokens here: the bucket is full, and the hour ends in a moment.
  test.each<[Purpose, number]>([
    ["star_history", 0.44 * LIMIT - 60],
    ["webhook", 0.47 * LIMIT - 60],
    ["enrich", 0.47 * LIMIT - 60],
    ["manual", ALL - 60],
    ["import", ALL - 60],
    ["revoke", ALL - 60],
    ["scheduled", ALL],
    ["reconcile", ALL],
    ["probe", ALL],
  ])("%s may start until %d are used", async (purpose, most) => {
    const atEnd = { resetAt: NOW + 1 };
    rows = { rest: restRow({ ...atEnd, used: Math.floor(most) - 2 }) };
    expect((await reserve(purpose)).isGranted).toBe(true);
    rows = { rest: restRow({ ...atEnd, resetAt: time + 1, refilledAt: time, used: most }) };
    expect(refused(await reserve(purpose))).toEqual({
      isGranted: false,
      reason: "budget",
      expectedAt: new Date(time + 1),
    });
  });

  test("scheduled work and star history need a token of their own", async () => {
    rows = { rest: restRow({ scheduledTokens: 0, starTokens: 0 }) };
    // 1,800 and 250 tokens an hour
    const next = refused(await reserve("scheduled"));
    expect(next).toMatchObject({ reason: "budget", expectedAt: new Date(NOW + 2 * SECOND) });
    expect(refused(await reserve("star_history")).expectedAt).toEqual(new Date(NOW + 14_400));

    await pass(2 * SECOND);
    expect((await reserve("scheduled")).isGranted).toBe(true);
    expect((await reserve("scheduled")).isGranted).toBe(false);
  });

  test("a bucket holds at most 2 minutes' worth", async () => {
    rows = { rest: restRow({ scheduledTokens: 0, starTokens: 0, refilledAt: NOW - HOUR }) };
    expect(await sendAll("scheduled", 200)).toBeLessThan(70);
  });

  test("work that must not wait uses scheduled tokens if the shared part has no room", async () => {
    rows = { rest: restRow({ used: 1_000 }) };
    expect((await reserve("manual")).isGranted).toBe(false);
    for (const purpose of ["reconcile", "probe"] as const) {
      const before = rows.rest?.scheduledTokens ?? 0;
      expect((await reserve(purpose)).isGranted).toBe(true);
      expect(rows.rest?.scheduledTokens).toBeCloseTo(before - 1, 0);
    }
  });

  test("the expected time is when there is room, if nothing else is sent", async () => {
    rows = { rest: restRow({ used: 1_000 }) };
    const { expectedAt } = refused(await reserve("manual"));
    const wait = (expectedAt?.getTime() ?? 0) - time;
    // 1,499 are free for the scheduled sync. The bucket holds 60, and 1,800 are released in an hour.
    expect(wait).toBeCloseTo(HOUR - (1_499 - 60) * 2 * SECOND, -1);

    await pass(wait - SECOND);
    expect((await reserve("manual")).isGranted).toBe(false);
    await pass(SECOND);
    expect((await reserve("manual")).isGranted).toBe(true);
  });

  test("a request that costs nothing needs no room", async () => {
    rows = { rest: restRow({ used: ALL }) };
    const free = granted(await reserve("probe", { cost: 0 }));
    await free.settle(answer());
    expect(used()).toBe(ALL);
  });

  test("a query that costs more than a bucket holds can be paid", async () => {
    rows = { graphql: restRow() };
    const expensive = { resource: "graphql", cost: 100 } as const;
    expect((await reserve("scheduled", expensive)).isGranted).toBe(true);
    expect(rows.graphql).toMatchObject({ used: 100, scheduledTokens: 0 });
  });

  test("REST and GraphQL have a budget each", async () => {
    rows = { rest: restRow({ used: ALL }) };
    expect((await reserve("manual")).isGranted).toBe(false);
    expect((await reserve("manual", { resource: "graphql" })).isGranted).toBe(true);
    expect(rows.graphql?.used).toBe(1);
  });
});

describe("the count of the hour", () => {
  test("the larger count is kept, with GitHub's limit and the end of its hour", async () => {
    const resetAt = NOW + 10 * MINUTE;
    await granted(await reserve("manual")).settle(answer(numbers(700, 12_500, resetAt)));
    expect(rows.rest).toMatchObject({ used: 700, limit: 12_500, resetAt });
    await granted(await reserve("manual")).settle(answer(numbers(3, 12_500, resetAt)));
    expect(used()).toBe(701);
  });

  test("a request without an answer stays counted, and one that did not leave does not", async () => {
    await granted(await reserve("manual")).settle(answer({ status: null }));
    expect(used()).toBe(1);
    await granted(await reserve("manual")).settle({ isSent: false });
    expect(used()).toBe(1);
  });

  test("a new hour starts at 0, and late answers of the old one do not count in it", async () => {
    rows = { rest: restRow({ used: 1_000, resetAt: NOW + SECOND }) };
    const free = granted(await reserve("scheduled"));
    const late = granted(await reserve("scheduled"));
    await pass(2 * SECOND);
    await granted(await reserve("scheduled")).settle(answer());
    expect(used()).toBe(1);

    await free.settle(answer({ status: 304 }));
    await late.settle(answer(numbers(1_002, LIMIT, NOW + SECOND)));
    expect(rows.rest).toMatchObject({ used: 1, resetAt: expect.any(Number) as number });
    expect(rows.rest?.resetAt).toBeGreaterThan(time);
  });

  test("a clock that was set back releases no token and makes no hour longer", async () => {
    rows = { rest: restRow({ scheduledTokens: 5, refilledAt: NOW + DAY, resetAt: NOW + DAY }) };
    await reserve("scheduled");
    expect(rows.rest).toMatchObject({ scheduledTokens: 4, resetAt: NOW + HOUR });
  });

  test("numbers that no column can hold do not stop the count", async () => {
    const huge = 999_999_999_999;
    await granted(await reserve("manual")).settle(answer(numbers(huge, huge)));
    expect(rows.rest).toMatchObject({ limit: 2 ** 31 - 1, used: 2 ** 31 - 1 });
  });
});

describe("the pause that GitHub asks for", () => {
  test("nothing leaves for as long as GitHub says, not even a test request", async () => {
    const retryAt = NOW + 120 * SECOND;
    await granted(await reserve("manual")).settle(secondary(retryAt));

    const refusal = { isGranted: false, reason: "rate_limit", expectedAt: new Date(retryAt) };
    for (const purpose of ["scheduled", "manual", "probe", "revoke"] as const) {
      expect(await reserve(purpose)).toEqual(refusal);
    }
    expect(await reserve("probe", { cost: 0 })).toEqual(refusal);
    expect(await reserve("manual", { resource: "graphql" })).toEqual(refusal);
    expect(rows.rest?.blockedUntil).toBe(retryAt);
    expect(onResume).not.toHaveBeenCalled();

    await pass(retryAt - time);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(recorded).toEqual([{ kind: "rate_limit", startedAt: NOW, endedAt: retryAt }]);
    expect((await reserve("manual")).isGranted).toBe(true);
  });

  test("without a time it is 60 seconds and doubles each time, up to a day", async () => {
    const lengths: number[] = [];
    for (let round = 0; round < 13; round++) {
      const one = granted(await reserve("manual"));
      const startedAt = time;
      await one.settle(secondary(null));
      const until = rows.rest?.blockedUntil ?? 0;
      lengths.push((until - startedAt) / MINUTE);
      await pass(until - time);
    }
    expect(lengths).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 1440, 1440]);
  });

  test("an answer that is no refusal starts the doubling again, a failure does not", async () => {
    const hitAgain = async () => {
      const one = granted(await reserve("manual"));
      const startedAt = time;
      await one.settle(secondary(null));
      const length = (rows.rest?.blockedUntil ?? 0) - startedAt;
      await pass(length);
      return length / MINUTE;
    };
    expect(await hitAgain()).toBe(1);
    await granted(await reserve("manual")).settle(answer({ status: 502 }));
    await granted(await reserve("manual")).settle(answer({ status: null }));
    await granted(await reserve("manual")).settle({ isSent: false });
    expect(await hitAgain()).toBe(2);
    await granted(await reserve("manual")).settle(answer({ status: 404 }));
    expect(await hitAgain()).toBe(1);
  });

  test("requests that hit the same limit together are one pause and one event", async () => {
    const [one, two, three] = [
      granted(await reserve("manual")),
      granted(await reserve("manual")),
      granted(await reserve("manual")),
    ];
    const startedAt = time;
    await one.settle(secondary(null));
    await two.settle(secondary(null));
    // It left before the pause, so it says nothing about what comes after.
    await three.settle(answer());
    expect(rows.rest?.blockedUntil).toBe(startedAt + MINUTE);
    expect(recorded).toHaveLength(1);
    expect(events).toEqual([
      {
        event: { name: "rate_limit_hit", fields: { resource: "rest", kind: "secondary" } },
        generation: 1,
      },
    ]);
    await pass(MINUTE);
    const next = granted(await reserve("manual"));
    const again = time;
    await next.settle(secondary(null));
    expect(rows.rest?.blockedUntil).toBe(again + 2 * MINUTE);
  });

  test("a late answer without a time after a pause with one gives 60 seconds", async () => {
    const [one, late] = [granted(await reserve("manual")), granted(await reserve("manual"))];
    await one.settle(secondary(time + SECOND));
    await pass(2 * SECOND);
    await late.settle(secondary(null));
    expect(rows.rest?.blockedUntil).toBe(time + MINUTE);
  });

  test.each([0, -5 * MINUTE])("a time that is over counts as none (%d ms)", async (ms) => {
    const one = granted(await reserve("manual"));
    await one.settle(secondary(time + ms));
    expect(rows.rest?.blockedUntil).toBe(time + MINUTE);
    expect(recorded).toEqual([{ kind: "rate_limit", startedAt: time }]);
  });

  test("a longer time during a pause makes it longer, a shorter one does not", async () => {
    const all = [await reserve("manual"), await reserve("manual"), await reserve("manual")];
    const [one, two, three] = all.map(granted);
    await one?.settle(secondary(NOW + 2 * MINUTE));
    await two?.settle(secondary(NOW + 5 * MINUTE));
    await three?.settle(secondary(NOW + MINUTE));
    await pass(3 * MINUTE);
    expect(onResume).not.toHaveBeenCalled();
    await pass(3 * MINUTE);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(recorded).toEqual([
      { kind: "rate_limit", startedAt: expect.any(Number) as number, endedAt: NOW + 5 * MINUTE },
    ]);
  });

  test("a new worker finds the pause, and starts the tick at its end", async () => {
    rows = { graphql: restRow({ blockedUntil: NOW + MINUTE }) };
    expect(await reserve("manual")).toMatchObject({ reason: "rate_limit" });
    await pass(2 * MINUTE);
    expect(onResume).toHaveBeenCalledTimes(1);
    // The heartbeat ends the row of the last worker.
    expect(recorded).toEqual([]);
  });

  test("a tick that fails does not end the budget", async () => {
    onResume.mockImplementation(() => {
      throw new Error("no tick");
    });
    await granted(await reserve("manual")).settle(secondary(NOW + MINUTE));
    await pass(2 * MINUTE);
    expect(lines.join()).toContain("The tick after a pause did not start");
    expect((await reserve("manual")).isGranted).toBe(true);
  });

  test("the worker can stop during a pause", async () => {
    const wait = vi.spyOn(clock, "wait").mockRejectedValue(new Error("stopped"));
    await granted(await reserve("manual")).settle(secondary(NOW + MINUTE));
    await flush();
    wait.mockRestore();
    expect(onResume).not.toHaveBeenCalled();
    expect(await reserve("manual")).toMatchObject({ reason: "rate_limit" });
  });
});

describe("the pace", () => {
  test("at most 600 requests a minute, in steps of 100 ms", async () => {
    const leftAt: number[] = [];
    const all = Array.from({ length: 700 }, () =>
      budget.reserve(request("probe")).then(async (reservation) => {
        if (reservation.isGranted) leftAt.push(time);
        await granted(reservation).settle(answer());
      }),
    );
    rows = { rest: restRow({ limit: 12_500 }) };
    await pass(MINUTE - 1);
    expect(leftAt).toHaveLength(600);
    await pass(MINUTE);
    await Promise.all(all);
    expect(leftAt.slice(0, 3)).toEqual([NOW, NOW + 100, NOW + 200]);
  });

  test.each<[readonly Purpose[], number]>([
    [["scheduled"], 4],
    [["import", "webhook", "manual"], 8],
  ])("%s: at most %d at once, and then first come, first served", async (purposes, most) => {
    rows = { rest: restRow() };
    const started: { name: number; end: () => Promise<void> }[] = [];
    for (let name = 0; name < most + 2; name++) {
      const purpose = purposes[name % purposes.length] as Purpose;
      void budget.reserve(request(purpose)).then((reservation) => {
        started.push({ name, end: () => granted(reservation).settle(answer()) });
      });
    }
    await pass(5 * SECOND);
    expect(started).toHaveLength(most);
    // A test request does not wait behind them.
    expect((await reserve("probe")).isGranted).toBe(true);

    await started[0]?.end();
    await pass(SECOND);
    expect(started.map(({ name }) => name)).toEqual(Array.from({ length: most + 1 }, (_, i) => i));
    await started[1]?.end();
    await started[2]?.end();
    await pass(SECOND);
    expect((await reserve(purposes[0] as Purpose)).isGranted).toBe(true);
  });

  test("a refused request ends its turn", async () => {
    rows = { rest: restRow({ scheduledTokens: 0 }) };
    for (let count = 0; count < 6; count++) {
      expect((await reserve("scheduled")).isGranted).toBe(false);
    }
  });

  test("a clock that was set back does not stop the requests", async () => {
    await reserve("manual");
    time = NOW - DAY;
    expect((await reserve("manual")).isGranted).toBe(true);
    expect(time).toBeLessThan(NOW - DAY + SECOND);
  });
});

describe("the signal", () => {
  const reason = new Error("given up");

  test("ends the wait for the pace, and gives back what was taken", async () => {
    rows = { rest: restRow() };
    const controller = new AbortController();
    await reserve("scheduled");
    const waiting = budget.reserve(request("scheduled"), controller.signal);
    await flush();
    expect(rows.rest).toMatchObject({ used: 2, scheduledTokens: 58 });
    controller.abort(reason);
    await expect(waiting).rejects.toBe(reason);
    expect(rows.rest).toMatchObject({ used: 1, scheduledTokens: 59 });
    // Its turn has ended too.
    for (let count = 0; count < 3; count++) await reserve("scheduled");
    expect(used()).toBe(4);
  });

  test("ends the wait for a turn", async () => {
    rows = { rest: restRow() };
    const first = granted(await reserve("scheduled"));
    for (let count = 0; count < 3; count++) await reserve("scheduled");
    const controller = new AbortController();
    const waiting = budget.reserve(request("scheduled"), controller.signal);
    const patient = budget.reserve(request("scheduled"), new AbortController().signal);
    await flush();
    controller.abort(reason);
    await expect(waiting).rejects.toBe(reason);
    await first.settle(answer());
    await pass(SECOND);
    expect((await patient).isGranted).toBe(true);
    expect(used()).toBe(5);
  });

  test("ends a reservation that waited for the database", async () => {
    const controller = new AbortController();
    const waiting = budget.reserve(request("manual"), controller.signal);
    controller.abort(reason);
    await expect(waiting).rejects.toBe(reason);
    expect(used()).toBe(0);
  });

  test("a limit that is hit meanwhile ends the wait for the pace too", async () => {
    const first = granted(await reserve("manual"));
    const waiting = budget.reserve(request("manual"));
    await flush();
    await first.settle(secondary(NOW + MINUTE));
    await pass(SECOND);
    expect(await waiting).toMatchObject({ reason: "rate_limit" });
    expect(used()).toBe(1);
  });
});

describe("after all data was deleted", () => {
  test("only the token is given back, and it is counted in memory", async () => {
    await granted(await reserve("manual")).settle(answer(numbers(300)));
    [rows, isDeleted] = [{}, true];
    generation = 2;

    expect(await reserve("scheduled")).toEqual({ isGranted: false, reason: "budget" });
    await granted(await reserve("revoke")).settle(answer({ status: 204 }));
    await granted(await reserve("probe", { cost: 0 })).settle(answer());
    expect(rows).toEqual({});

    isDeleted = false;
    await reserve("manual");
    expect(used()).toBe(302);
  });

  test("the pause goes on", async () => {
    const one = granted(await reserve("manual"));
    [rows, isDeleted] = [{}, true];
    await one.settle(secondary(NOW + MINUTE));
    expect(rows).toEqual({});
    expect(await reserve("revoke")).toMatchObject({ reason: "rate_limit" });
  });
});

describe("the database is out", () => {
  test("no request may leave", async () => {
    storeFails = true;
    await expect(reserve("manual")).rejects.toThrow("the database is out");
    storeFails = false;
    expect((await reserve("manual")).isGranted).toBe(true);
  });

  test("the answer still counts, and the pause is stored later", async () => {
    const [one, two] = [granted(await reserve("manual")), granted(await reserve("manual"))];
    storeFails = true;
    await expect(one.settle(answer())).resolves.toBeUndefined();
    await two.settle(secondary(NOW + 10 * MINUTE));
    expect(lines.join()).toContain("What a request to GitHub has cost is not stored");
    expect(rows.rest?.blockedUntil).toBe(0);
    expect(await reserve("manual")).toMatchObject({ reason: "rate_limit" });

    storeFails = false;
    await pass(MINUTE);
    expect(rows.rest?.blockedUntil).toBe(NOW + 10 * MINUTE);
    expect(used()).toBe(2);
  });
});
