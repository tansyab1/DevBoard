import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  ALL,
  answer,
  clock,
  DAY,
  flush,
  granted,
  holdStore,
  HOUR,
  MINUTE,
  newBudget,
  NOW,
  pass,
  refused,
  request,
  reserve,
  restRow,
  SECOND,
  secondary,
  used,
  world,
  resetWorld,
} from "@/tests/unit/support/budget-world";
import type { Purpose, Reservation } from "../gateway";

beforeEach(resetWorld);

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
    expect(world.rows.rest?.blockedUntil).toBe(retryAt);
    expect(world.onResume).not.toHaveBeenCalled();

    await pass(retryAt - world.time);
    expect(world.onResume).toHaveBeenCalledTimes(1);
    expect(world.recorded).toEqual([{ kind: "rate_limit", startedAt: NOW, endedAt: retryAt }]);
    expect((await reserve("manual")).isGranted).toBe(true);
  });

  test("without a time it is 60 seconds and doubles each time, up to a day", async () => {
    const lengths: number[] = [];
    for (let round = 0; round < 13; round++) {
      const one = granted(await reserve("manual"));
      const startedAt = world.time;
      await one.settle(secondary(null));
      const until = world.rows.rest?.blockedUntil ?? 0;
      lengths.push((until - startedAt) / MINUTE);
      await pass(until - world.time);
    }
    expect(lengths).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 1440, 1440]);
  });

  test("an answer that is no refusal starts the doubling again, a failure does not", async () => {
    const hitAgain = async () => {
      const one = granted(await reserve("manual"));
      const startedAt = world.time;
      await one.settle(secondary(null));
      const length = (world.rows.rest?.blockedUntil ?? 0) - startedAt;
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
    const startedAt = world.time;
    await one.settle(secondary(null));
    await two.settle(secondary(null));
    // It left before the pause, so it says nothing about what comes after.
    await three.settle(answer());
    expect(world.rows.rest?.blockedUntil).toBe(startedAt + MINUTE);
    expect(world.recorded).toHaveLength(1);
    expect(world.events).toEqual([
      {
        event: { name: "rate_limit_hit", fields: { resource: "rest", kind: "secondary" } },
        generation: 1,
      },
    ]);
    await pass(MINUTE);
    const next = granted(await reserve("manual"));
    const again = world.time;
    await next.settle(secondary(null));
    expect(world.rows.rest?.blockedUntil).toBe(again + 2 * MINUTE);
  });

  test("a late answer without a time after a pause with one gives 60 seconds", async () => {
    const [one, late] = [granted(await reserve("manual")), granted(await reserve("manual"))];
    await one.settle(secondary(world.time + SECOND));
    await pass(2 * SECOND);
    await late.settle(secondary(null));
    expect(world.rows.rest?.blockedUntil).toBe(world.time + MINUTE);
  });

  test.each([0, -5 * MINUTE])("a time that is over counts as none (%d ms)", async (ms) => {
    const one = granted(await reserve("manual"));
    await one.settle(secondary(world.time + ms));
    expect(world.rows.rest?.blockedUntil).toBe(world.time + MINUTE);
    expect(world.recorded).toEqual([{ kind: "rate_limit", startedAt: world.time }]);
  });

  test("a longer time during a pause makes it longer, a shorter one does not", async () => {
    const all = [await reserve("manual"), await reserve("manual"), await reserve("manual")];
    const [one, two, three] = all.map(granted);
    await one?.settle(secondary(NOW + 2 * MINUTE));
    await two?.settle(secondary(NOW + 5 * MINUTE));
    await three?.settle(secondary(NOW + MINUTE));
    await pass(3 * MINUTE);
    expect(world.onResume).not.toHaveBeenCalled();
    await pass(3 * MINUTE);
    expect(world.onResume).toHaveBeenCalledTimes(1);
    expect(world.recorded).toEqual([
      { kind: "rate_limit", startedAt: expect.any(Number) as number, endedAt: NOW + 5 * MINUTE },
    ]);
  });

  test("a new worker finds the pause, and starts the tick at its end", async () => {
    world.rows = { graphql: restRow({ blockedUntil: NOW + MINUTE }) };
    expect(await reserve("manual")).toMatchObject({ reason: "rate_limit" });
    await pass(2 * MINUTE);
    expect(world.onResume).toHaveBeenCalledTimes(1);
    // The heartbeat ends the row of the last worker.
    expect(world.recorded).toEqual([]);
  });

  test.each([
    ["in memory", false],
    ["found by a new worker", true],
  ])("a clock that is set back makes no pause longer (%s)", async (_name, isRestarted) => {
    await granted(await reserve("manual")).settle(secondary(world.time + MINUTE));
    if (isRestarted) world.budget = newBudget();
    world.time -= 3 * HOUR;

    const until = new Date(world.time + MINUTE);
    expect(refused(await world.budget.admitToken()).expectedAt).toEqual(until);
    expect(refused(await reserve("probe")).expectedAt).toEqual(until);
    await pass(until.getTime() - world.time);
    // What is stored does not start it again.
    expect((await world.budget.admitToken()).isGranted).toBe(true);
    expect((await reserve("probe")).isGranted).toBe(true);
    expect((await reserve("probe")).isGranted).toBe(true);
    expect((await world.budget.admitToken()).isGranted).toBe(true);
  });

  test("a tick that fails does not end the budget", async () => {
    world.onResume.mockImplementation(() => {
      throw new Error("no tick");
    });
    await granted(await reserve("manual")).settle(secondary(NOW + MINUTE));
    await pass(2 * MINUTE);
    expect(world.lines.join()).toContain("The tick after a pause did not start");
    expect((await reserve("manual")).isGranted).toBe(true);
  });

  test("the worker can stop during a pause", async () => {
    const wait = vi.spyOn(clock, "wait").mockRejectedValue(new Error("stopped"));
    await granted(await reserve("manual")).settle(secondary(NOW + MINUTE));
    await flush();
    wait.mockRestore();
    expect(world.onResume).not.toHaveBeenCalled();
    expect(await reserve("manual")).toMatchObject({ reason: "rate_limit" });
  });
});

describe("a request for a token", () => {
  test("may leave, and is not counted", async () => {
    world.rows = { rest: restRow({ used: ALL }) };
    expect((await world.budget.admitToken()).isGranted).toBe(true);
    expect(used()).toBe(ALL);
  });

  test("does not leave during a pause, also not after a restart", async () => {
    await granted(await reserve("manual")).settle(secondary(world.time + 120 * SECOND));
    const refusal = {
      reason: "rate_limit",
      expectedAt: new Date(world.rows.rest?.blockedUntil ?? 0),
    };
    expect(await world.budget.admitToken()).toMatchObject(refusal);
    world.budget = newBudget();
    expect(await world.budget.admitToken()).toMatchObject(refusal);
    await pass(120 * SECOND);
    expect((await world.budget.admitToken()).isGranted).toBe(true);
  });

  test("that meets a limit starts a pause for every request, with its event", async () => {
    const admission = await world.budget.admitToken();
    if (!admission.isGranted) throw new Error("refused");
    await admission.hitLimit({ kind: "secondary", retryAt: null });

    const until = new Date(NOW + MINUTE);
    expect(refused(await reserve("probe")).expectedAt).toEqual(until);
    expect(world.rows.rest).toMatchObject({ used: 0, blockedUntil: until.getTime() });
    expect(world.recorded).toEqual([{ kind: "rate_limit", startedAt: NOW }]);
    expect(world.events).toHaveLength(1);
  });

  test("does not leave if nobody can say whether there is a pause", async () => {
    world.storeFails = true;
    await expect(world.budget.admitToken()).rejects.toThrow("the database is out");
  });
});

describe("the pace", () => {
  test("at most 600 requests a minute, in steps of 100 ms", async () => {
    const leftAt: number[] = [];
    const all = Array.from({ length: 700 }, () =>
      world.budget.reserve(request("probe")).then(async (reservation) => {
        if (reservation.isGranted) leftAt.push(world.time);
        await granted(reservation).settle(answer());
      }),
    );
    world.rows = { rest: restRow({ limit: 12_500 }) };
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
    world.rows = { rest: restRow() };
    const started: { name: number; end: () => Promise<void> }[] = [];
    for (let name = 0; name < most + 2; name++) {
      const purpose = purposes[name % purposes.length] as Purpose;
      void world.budget.reserve(request(purpose)).then((reservation) => {
        started.push({ name, end: () => granted(reservation).settle(answer()) });
      });
    }
    await pass(5 * SECOND);
    expect(started).toHaveLength(most);
    // A test request does not wait behind them.
    expect((await reserve("probe")).isGranted).toBe(true);

    await started[0]?.end();
    await pass(SECOND);
    const names = Array.from({ length: most + 1 }, (_, i) => i);
    expect(started.map(({ name }) => name)).toEqual(names);
    await started[1]?.end();
    await started[2]?.end();
    await pass(SECOND);
    expect((await reserve(purposes[0] as Purpose)).isGranted).toBe(true);
  });

  test.each<[Purpose, number]>([
    ["scheduled", 4],
    ["manual", 8],
  ])("%s: the one that takes over a turn leaves no turn free", async (purpose, most) => {
    world.rows = { rest: restRow() };
    const all = Array.from({ length: most + 1 }, () => world.budget.reserve(request(purpose)));
    await pass(5 * SECOND);
    await granted(await (all[0] as Promise<Reservation>)).settle(answer());
    await pass(SECOND);
    expect((await (all[most] as Promise<Reservation>)).isGranted).toBe(true);

    let hasStarted = false;
    void world.budget.reserve(request(purpose)).then(() => (hasStarted = true));
    await pass(5 * SECOND);
    expect(hasStarted).toBe(false);
  });

  test("a turn ends with the answer, and not only when that is stored", async () => {
    world.rows = { rest: restRow() };
    const all = Array.from({ length: 5 }, () => world.budget.reserve(request("scheduled")));
    await pass(SECOND);
    const first = granted(await (all[0] as Promise<Reservation>));
    const release = holdStore();
    const before = world.changes;
    const settled = first.settle(answer());
    await flush();
    // The first one stores its cost, and the fifth one asks for room.
    expect(world.changes - before).toBe(2);
    release();
    await settled;
  });

  describe("what runs after the syncs waits behind them (R-005)", () => {
    const LATER: readonly Purpose[] = ["enrich", "star_history"];

    test.each(LATER)(
      "%s leaves after all others that wait, also those that come later",
      async (purpose) => {
        world.rows = { rest: restRow() };
        const left: Purpose[] = [];
        const ask = (one: Purpose) =>
          world.budget.reserve(request(one)).then(async (reservation) => {
            left.push(one);
            await granted(reservation).settle(answer());
          });
        await reserve("reconcile");
        const all = [ask(purpose), ask("import"), ask(purpose), ask("import")];
        await pass(100);
        all.push(ask("scheduled"), ask("manual"), ask("webhook"), ask("reconcile"), ask("probe"));
        await pass(MINUTE);
        await Promise.all(all);
        expect(left.slice(0, 3)).toEqual(["import", "probe", "import"]);
        expect(left.slice(3, 7).toSorted()).toEqual([
          "manual",
          "reconcile",
          "scheduled",
          "webhook",
        ]);
        expect(left.slice(7)).toEqual([purpose, purpose]);
      },
    );

    test("among themselves, the first one that came goes first", async () => {
      world.rows = { rest: restRow() };
      const left: number[] = [];
      const all = [0, 1, 2, 3].map((name) =>
        world.budget
          .reserve(request(LATER[name % 2] as Purpose))
          .then((reservation) => (left.push(name), granted(reservation).settle(answer()))),
      );
      await pass(SECOND);
      await Promise.all(all);
      expect(left).toEqual([0, 1, 2, 3]);
    });

    test("they are not starved: 200 apps every 5 minutes, all their probes and a full import beside", async () => {
      // 200 apps with 4 probes each in a period of 4 minutes are 1 request every 300 ms. The import adds one every
      // 200 ms. Together they need 8.3 of the 10 requests that may leave in a second.
      world.rows = { rest: restRow({ limit: 12_500, scheduledTokens: 150 }) };
      const waits: number[] = [];
      const others: Promise<unknown>[] = [];
      const send = (purpose: Purpose) =>
        world.budget
          .reserve(request(purpose))
          .then((reservation) => granted(reservation).settle(answer()));
      let later: Promise<unknown> = Promise.resolve();
      for (let step = 0; step < 300; step++) {
        if (step % 3 === 0) others.push(send("scheduled"));
        if (step % 2 === 0) others.push(send("import"));
        if (step % 10 === 0) {
          const since = world.time;
          later = send("enrich").then(() => waits.push(world.time - since));
        }
        await pass(100);
      }
      await pass(5 * SECOND);
      await Promise.all([...others, later]);
      expect(waits).toHaveLength(30);
      expect(Math.max(...waits)).toBeLessThanOrEqual(SECOND);
    });

    test("a job that ends while it waits takes no step from the others, and gets its cost back", async () => {
      world.rows = { rest: restRow() };
      const job = new AbortController();
      await reserve("import");
      const waiting = world.budget.reserve(request("enrich"), job.signal);
      const next = world.budget.reserve(request("import"));
      await flush();
      expect(used()).toBe(3);
      job.abort(new Error("timeout"));
      await expect(waiting).rejects.toThrow("timeout");
      expect(used()).toBe(2);
      const before = world.time;
      await pass(100);
      expect((await next).isGranted).toBe(true);
      expect(world.time - before).toBe(100);
    });
  });

  test("a test request goes before all others that wait", async () => {
    const others = Array.from({ length: 200 }, () => world.budget.reserve(request("enrich")));
    await flush();
    const probe = world.budget.reserve(request("probe"));
    let leftAt = 0;
    void probe.then(() => (leftAt = world.time));
    await pass(30 * SECOND);
    await Promise.all(others);
    expect(leftAt - NOW).toBe(100);
  });

  test("if the worker stops, no request waits on", async () => {
    await reserve("probe");
    const wait = vi.spyOn(clock, "wait").mockRejectedValue(new Error("stopped"));
    const ends = await Promise.allSettled([
      world.budget.reserve(request("probe"), new AbortController().signal),
      world.budget.reserve(request("manual")),
    ]);
    wait.mockRestore();
    expect(ends.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    expect(used()).toBe(1);
  });

  test("a refused request ends its turn", async () => {
    world.rows = { rest: restRow({ scheduledTokens: 0 }) };
    for (let count = 0; count < 6; count++) {
      expect((await reserve("scheduled")).isGranted).toBe(false);
    }
  });

  test("a clock that was set back does not stop the requests", async () => {
    await reserve("manual");
    world.time = NOW - DAY;
    expect((await reserve("manual")).isGranted).toBe(true);
    expect(world.time).toBeLessThan(NOW - DAY + SECOND);
  });
});

describe("the signal", () => {
  const reason = new Error("given up");

  test("ends the wait for the pace, and gives back what was taken", async () => {
    world.rows = { rest: restRow() };
    const controller = new AbortController();
    await reserve("scheduled");
    const waiting = world.budget.reserve(request("scheduled"), controller.signal);
    await flush();
    expect(world.rows.rest).toMatchObject({ used: 2, scheduledTokens: 58 });
    controller.abort(reason);
    await expect(waiting).rejects.toBe(reason);
    expect(world.rows.rest).toMatchObject({ used: 1, scheduledTokens: 59 });
    // Its turn has ended too.
    for (let count = 0; count < 3; count++) await reserve("scheduled");
    expect(used()).toBe(4);
  });

  test("of the last one that waits for the pace takes no step from the next", async () => {
    const controller = new AbortController();
    await reserve("probe");
    const waiting = world.budget.reserve(request("probe"), controller.signal);
    await flush();
    controller.abort(reason);
    await expect(waiting).rejects.toBe(reason);
    await pass(100);
    const before = world.time;
    expect((await reserve("probe")).isGranted).toBe(true);
    expect(world.time).toBe(before);
  });

  test("ends the wait for a turn", async () => {
    world.rows = { rest: restRow() };
    const first = granted(await reserve("scheduled"));
    for (let count = 0; count < 3; count++) await reserve("scheduled");
    const controller = new AbortController();
    const waiting = world.budget.reserve(request("scheduled"), controller.signal);
    const patient = world.budget.reserve(request("scheduled"), new AbortController().signal);
    await flush();
    controller.abort(reason);
    await expect(waiting).rejects.toBe(reason);
    await first.settle(answer());
    await pass(SECOND);
    expect((await patient).isGranted).toBe(true);
    expect(used()).toBe(5);
  });

  test.each(["scheduled", "probe"] as const)(
    "one that has ended takes nothing (%s)",
    async (purpose) => {
      for (let count = 0; count < 5; count++) {
        await expect(
          world.budget.reserve(request(purpose), AbortSignal.abort(reason)),
        ).rejects.toBe(reason);
      }
      expect(world.changes).toBe(0);
      world.rows = { rest: restRow() };
      expect((await reserve("scheduled")).isGranted).toBe(true);
    },
  );

  test("ends the wait for the database, and what is taken later is given back", async () => {
    const release = holdStore();
    const controller = new AbortController();
    const waiting = world.budget.reserve(request("manual"), controller.signal);
    await flush();
    controller.abort(reason);
    await expect(waiting).rejects.toBe(reason);
    release();
    await flush();
    expect(used()).toBe(0);
  });

  test("a failure or a refusal after the end of the signal harms nobody", async () => {
    for (const isOut of [true, false]) {
      world.rows = { rest: restRow({ used: ALL }) };
      const release = holdStore();
      const controller = new AbortController();
      const waiting = world.budget.reserve(request("manual"), controller.signal);
      await flush();
      controller.abort(reason);
      await expect(waiting).rejects.toBe(reason);
      world.storeFails = isOut;
      release();
      await flush();
    }
    expect(world.lines).toHaveLength(1);
    expect(world.lines[0]).toContain("A reservation that nobody waits for has failed");
    expect(used()).toBe(ALL);
  });

  test("a failure of the database reaches the caller that has a signal", async () => {
    world.storeFails = true;
    const waiting = world.budget.reserve(request("manual"), new AbortController().signal);
    await expect(waiting).rejects.toThrow("the database is out");
  });

  test("a limit that is hit meanwhile ends the wait for the pace too", async () => {
    const first = granted(await reserve("manual"));
    const waiting = world.budget.reserve(request("manual"));
    await flush();
    await first.settle(secondary(NOW + MINUTE));
    await pass(SECOND);
    expect(await waiting).toMatchObject({ reason: "rate_limit" });
    expect(used()).toBe(1);
  });
});
