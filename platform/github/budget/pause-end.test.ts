import { beforeEach, describe, expect, test } from "vitest";
import {
  flush,
  granted,
  HOUR,
  MINUTE,
  newBudget,
  NOW,
  pass,
  refused,
  request,
  reserve,
  resetWorld,
  restRow,
  SECOND,
  secondary,
  used,
  world,
} from "@/tests/unit/support/budget-world";
import { createPace } from "./pace";

beforeEach(resetWorld);

/** Every timer ends now, whatever the wall clock says. */
async function endWaits(): Promise<void> {
  const { waits } = world;
  world.waits = [];
  for (const { resolve } of waits) resolve();
  await flush();
}

test("an event that cannot be stored does not hold up the pause of a later limit", async () => {
  world.recordFails = true;
  const [one, two] = [granted(await reserve("manual")), granted(await reserve("manual"))];
  await one.settle(secondary(NOW + MINUTE));
  world.storeFails = true;
  await two.settle(secondary(NOW + HOUR));
  world.storeFails = false;
  await pass(10 * SECOND);

  world.budget = newBudget();
  expect(refused(await reserve("manual")).expectedAt).toEqual(new Date(NOW + HOUR));
  // It is still tried again.
  world.recordFails = false;
  await pass(2 * MINUTE);
  expect(world.events).toHaveLength(1);
});

describe("the end of a pause", () => {
  test("clears both rows, so that a clock set far back does not start it again after a restart", async () => {
    const rest = granted(await reserve("manual"));
    const graphql = granted(await reserve("manual", { resource: "graphql" }));
    await rest.settle(secondary(NOW + HOUR));
    await graphql.settle(secondary(NOW + HOUR));
    await pass(HOUR);
    expect(world.onResume).toHaveBeenCalledTimes(1);

    world.budget = newBudget();
    world.time = NOW - 10 * HOUR;
    expect((await world.budget.admitToken()).isGranted).toBe(true);
    expect((await reserve("probe")).isGranted).toBe(true);
  });

  test("clears nothing if the next pause has begun before the rows could be cleared", async () => {
    const [one, two] = [granted(await reserve("manual")), granted(await reserve("manual"))];
    await one.settle(secondary(NOW + MINUTE));
    // The rows are cleared only at the second try, a second later.
    await pass(30 * SECOND);
    world.storeFails = true;
    await pass(MINUTE);
    world.storeFails = false;
    await two.settle(secondary(NOW + HOUR));
    expect(world.rows.rest?.blockedUntil).toBe(NOW + HOUR);
    await pass(2 * MINUTE);

    world.budget = newBudget();
    expect(refused(await reserve("manual")).expectedAt).toEqual(new Date(NOW + HOUR));
  });

  test("is the end of the wait, although the clock was set back meanwhile", async () => {
    await granted(await reserve("manual")).settle(secondary(NOW + MINUTE));
    world.time = NOW - 10 * SECOND;
    await endWaits();
    expect(world.onResume).toHaveBeenCalledTimes(1);
    expect((await world.budget.admitToken()).isGranted).toBe(true);
  });

  test("is never before the start of its row, which the database would refuse", async () => {
    const one = granted(await reserve("manual"));
    const startedAt = world.time;
    await one.settle(secondary(NOW + MINUTE));
    world.time = NOW - HOUR;
    await endWaits();
    expect(world.recorded).toEqual([{ kind: "rate_limit", startedAt, endedAt: startedAt }]);
  });
});

test("a request whose caller has left before the budget is asked takes nothing", async () => {
  world.rows = { rest: restRow() };
  const controller = new AbortController();
  const reason = new Error("given up");
  const reserving = world.budget.reserve(request("manual"), controller.signal);
  // Its turn has begun, and nothing listens to the signal yet.
  controller.abort(reason);
  await expect(reserving).rejects.toBe(reason);
  await flush();
  expect(world.changes).toBe(0);
  expect(used()).toBe(0);
});

test("a timer that ends a little early does not shorten the step after it", async () => {
  let time = 0;
  const waits: number[] = [];
  const pace = createPace({
    now: () => time,
    wait: (ms) => {
      waits.push(ms);
      time += ms - 1;
      return Promise.resolve();
    },
  });
  await pace.space("manual", undefined);
  await pace.space("manual", undefined);
  expect(waits).toEqual([100]);
  // The second one was due at 100 and left at 99. The third one is due at 200.
  time = 199;
  await pace.space("manual", undefined);
  expect(waits).toEqual([100, 1]);
});
