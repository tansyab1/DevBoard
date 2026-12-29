import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { z } from "zod";
import type { Database } from "@/platform/db";
import { deleteWithLock, writeWithLock } from "@/platform/db/instance-lock";
import { githubConnection, instanceState } from "@/platform/db/schema";
import { GatewayError, type GithubGateway } from "@/platform/github/gateway";
import type { InstallationTokens } from "@/platform/github/tokens";
import { createLogger } from "@/platform/logging";
import { deleteEverything } from "@/tests/support/deletion-race";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import type { WorkerContext } from "@/worker/context";
import { createTokenForgetter } from "@/worker/forget-token";
import { tick } from "@/worker/handlers/tick";
import { MINUTE, SECOND, startWorld, type World } from "./support/github";
import { setupPostgres } from "./support/postgres";

/*
 * No expectation here compares the text of a token, because a failed one would print it. They compare
 * numbers and what GitHub says to the token.
 */

const postgres = setupPostgres();
let world: World;
let finished: ReturnType<typeof vi.fn<() => void>>;
let run: ReturnType<typeof tick>["run"];

/** The real tick, with the real gateway and the real memory for tokens. */
const contextOf = (more: Partial<WorkerContext> = {}) =>
  ({
    database: world.database.app,
    jobs: world.jobs,
    ticks: { finished },
    log: createLogger((line) => world.lines.push(JSON.parse(line) as Record<string, unknown>)),
    gateway: world.connection.gateway,
    tokens: world.connection.tokens,
    ...more,
  }) as unknown as WorkerContext;
const runTick = (write = writeWithLock, signal = new AbortController().signal) =>
  run(null, { jobId: "", signal, write });

beforeEach(async () => {
  world = await startWorld(postgres);
  finished = vi.fn();
  run = tick(contextOf()).run;
});
afterEach(() => world.close());

const deleteAll = () => deleteWithLock(world.database.app, deleteEverything);
async function signIn() {
  const { owner } = world.database;
  await owner.update(instanceState).set({ status: "active" });
  await owner
    .insert(githubConnection)
    .values({ installationId: INSTALLATION_ID, status: "connected" });
}

const revocations = () => world.sent("token_revocation").length;
/** Empties the memory. */
const numberHeld = async () => (await world.connection.tokens.drop()).length;
const ask = (token: string, method: string, path: string) =>
  fetch(`${world.fake.urls.api}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "user-agent": "test" },
  });
/** What GitHub says to a reader with each of these tokens. */
const statusOf = (...tokens: string[]) =>
  Promise.all(
    tokens.map(async (token) => (await ask(token, "GET", "/installation/repositories")).status),
  );
const revokeAtGithub = async (token: string) => {
  await ask(token, "DELETE", "/installation/token");
  world.control.clearRequests();
};
/** Another token takes the place of this one, which GitHub still accepts for some minutes. */
const renew = async () => {
  world.pass(56 * MINUTE);
  return world.connection.tokens.get();
};
const failures = () =>
  world.lines.filter(({ level }) => ["warn", "error", "fatal"].includes(String(level)));
const isInLog = (...tokens: string[]) => {
  const log = JSON.stringify(world.lines);
  return tokens.some((token) => log.includes(token));
};

describe("the first tick after a deletion", () => {
  test("revokes the held token at GitHub, and the next one has nothing to do", async () => {
    const token = await world.connection.tokens.get();
    await runTick();
    expect(await statusOf(token)).toEqual([200]);
    expect(revocations()).toBe(0);

    await deleteAll();
    await runTick();
    expect(world.sent("token_revocation")).toMatchObject([{ status: 204 }]);
    expect(await statusOf(token)).toEqual([401]);
    expect(finished).toHaveBeenCalledTimes(2);

    await runTick();
    expect(revocations()).toBe(1);
    expect(await numberHeld()).toBe(0);
    expect(failures()).toEqual([]);
    expect(isInLog(token)).toBe(false);
  });

  test("is also the first tick of the process", async () => {
    const token = await world.connection.tokens.get();
    await deleteAll();
    await runTick();
    expect(await statusOf(token)).toEqual([401]);
  });

  test.each([204, 502])(
    "the memory is empty before the request leaves, also when the revocation fails (%i)",
    async (status) => {
      if (status !== 204) world.fail({ kind: "token_revocation" }, status);
      const held: number[] = [];
      const rest = async (request: Parameters<GithubGateway["rest"]>[0]) => {
        held.push(await numberHeld());
        return world.connection.gateway.rest(request);
      };
      run = tick(
        contextOf({ gateway: { ...world.connection.gateway, rest } as GithubGateway }),
      ).run;
      await world.connection.tokens.get();
      await deleteAll();
      await runTick();
      expect(held).toEqual([0]);
      expect(world.sent("token_revocation")).toMatchObject([{ status }]);
    },
  );

  test("a failed revocation is logged with a code and without the token, is not repeated, and the tick goes on", async () => {
    const token = await world.connection.tokens.get();
    world.fail({ kind: "token_revocation" });
    await deleteAll();
    await signIn();
    await runTick();
    await runTick();
    // No retry, and no test of the breaker either.
    expect(world.sent().map(({ kind }) => kind)).toEqual(["token", "token_revocation"]);
    expect(failures()).toContainEqual(
      expect.objectContaining({
        msg: "An installation token was not revoked, and ends by itself",
        code: "server_error",
        status: 502,
      }),
    );
    expect(isInLog(token)).toBe(false);
    expect(finished).toHaveBeenCalledTimes(2);
    expect(await world.pauses()).toEqual([]);
    // No breaker holds up the next request.
    expect(await world.sync(0, { purpose: "manual" })).toBe("done");
  });

  test("a new sign-in before the tick changes nothing: the old token is revoked", async () => {
    const old = await world.connection.tokens.get();
    await deleteAll();
    await signIn();
    // The memory still has the old one, because it is of the same installation.
    expect((await world.connection.tokens.get()) === old).toBe(true);
    await runTick();
    expect(await statusOf(old)).toEqual([401]);
    const own = await world.connection.tokens.get();
    await runTick();
    expect(await statusOf(own)).toEqual([200]);
    expect(revocations()).toBe(1);
  });

  test("without a held token no request leaves", async () => {
    await deleteAll();
    await runTick();
    expect(world.sent()).toEqual([]);
    expect(finished).toHaveBeenCalledTimes(1);
    expect(failures()).toEqual([]);
  });
});

describe("two deletions", () => {
  test("in a row before one tick, revoke the token once", async () => {
    const token = await world.connection.tokens.get();
    await deleteAll();
    await signIn();
    await deleteAll();
    await runTick();
    await runTick();
    expect(await statusOf(token)).toEqual([401]);
    expect(revocations()).toBe(1);
  });

  test("with a tick after each, revoke the token of each", async () => {
    const tokens: string[] = [];
    for (let deletion = 0; deletion < 2; deletion++) {
      tokens.push(await world.connection.tokens.get());
      await deleteAll();
      await runTick();
      await signIn();
    }
    expect(await statusOf(...tokens)).toEqual([401, 401]);
    expect(revocations()).toBe(2);
  });

  test("a deletion after the comparison is found by the next tick", async () => {
    const token = await world.connection.tokens.get();
    await runTick(async (...input) => {
      await deleteAll();
      return writeWithLock(...input);
    });
    expect(await statusOf(token)).toEqual([200]);
    await runTick();
    expect(await statusOf(token)).toEqual([401]);
  });

  test("a deletion while a token is being revoked is found by the next tick", async () => {
    const first = await world.connection.tokens.get();
    await deleteAll();
    world.control.addFault({
      match: { kind: "token_revocation" },
      effect: { type: "delay", ms: 300 },
      times: 1,
    });
    const ticking = runTick();
    await vi.waitFor(() => expect(revocations()).toBe(1));
    await signIn();
    const second = await world.connection.tokens.get();
    await deleteAll();
    await ticking;
    expect(await statusOf(first, second)).toEqual([401, 200]);
    await runTick();
    expect(await statusOf(second)).toEqual([401]);
    expect(revocations()).toBe(2);
  });

  test("a deletion while the tick waits for a token request is found by the next tick", async () => {
    world.control.addFault({
      match: { kind: "token" },
      effect: { type: "delay", ms: 500 },
      times: 1,
    });
    const late = world.connection.tokens.get();
    await vi.waitFor(() => expect(world.sent("token")).toHaveLength(1));
    await deleteAll();
    const drop = vi.spyOn(world.connection.tokens, "drop");
    const ticking = runTick();
    await vi.waitFor(() => expect(drop).toHaveBeenCalled());
    await signIn();
    const second = await world.connection.tokens.get();
    await deleteAll();
    await Promise.allSettled([ticking, late]);
    expect(await statusOf(second)).toEqual([200]);
    await runTick();
    expect(await statusOf(second)).toEqual([401]);
    expect(revocations()).toBe(2);
  });
});

describe("requests that may not leave", () => {
  test("without room in the shared budget the revocation is refused, and the token ends by itself", async () => {
    const token = await world.connection.tokens.get();
    await world.useAll();
    expect(await world.sync()).toBe("no_budget");
    await deleteAll();
    await runTick();
    await runTick();
    expect(revocations()).toBe(0);
    expect(failures()).toMatchObject([{ code: "no_budget" }]);
    expect(await numberHeld()).toBe(0);
    expect(await statusOf(token)).toEqual([200]);
    world.pass(61 * MINUTE);
    expect(await statusOf(token)).toEqual([401]);
  });

  test("during a rate-limit pause no request leaves, the memory is empty at once, and the token is not revoked later either", async () => {
    const token = await world.connection.tokens.get();
    const effect = {
      type: "answer",
      status: 403,
      headers: { "retry-after": "120" },
      body: { message: "You have exceeded a secondary rate limit." },
    } as const;
    world.control.addFault({ match: { kind: "repository" }, effect, times: 1 });
    expect(await world.sync()).toBe("rate_limited");
    await deleteAll();
    world.control.clearRequests();
    await runTick();
    expect(await numberHeld()).toBe(0);
    expect(world.sent()).toEqual([]);

    world.pass(121 * SECOND);
    await signIn();
    await runTick();
    expect(revocations()).toBe(0);
    expect(await statusOf(token)).toEqual([200]);
  });

  test("after the signal of the job no request leaves", async () => {
    await world.connection.tokens.get();
    await deleteAll();
    await expect(runTick(writeWithLock, AbortSignal.abort(new Error("late")))).resolves.toBe(
      undefined,
    );
    expect(revocations()).toBe(0);
    expect(await numberHeld()).toBe(0);
    expect(failures()).toMatchObject([{ code: "stopped" }]);
  });
});

describe("tokens that are not simply held", () => {
  test("a token request that runs during the deletion leaves no token behind", async () => {
    world.control.addFault({ match: { kind: "token" }, effect: { type: "delay", ms: 300 } });
    const reading = world.connection.tokens.get().then(
      () => "a token",
      () => "no token",
    );
    await vi.waitFor(() => expect(world.sent("token")).toHaveLength(1));
    await deleteAll();
    await runTick();
    expect(await reading).toBe("no token");
    expect(world.sent("token_revocation")).toMatchObject([{ status: 204 }]);
    expect(await numberHeld()).toBe(0);
  });

  test("a 401 to the revocation means that the token is already gone, and is no failure", async () => {
    await revokeAtGithub(await world.connection.tokens.get());
    await deleteAll();
    await runTick();
    expect(world.sent()).toMatchObject([{ kind: "token_revocation", status: 401 }]);
    expect(failures()).toEqual([]);
  });

  test("a token that `drop()` names twice is revoked once", async () => {
    const tokens = [await world.connection.tokens.get(), await renew()];
    const drop = () => Promise.resolve([...tokens, ...tokens]);
    run = tick(contextOf({ tokens: { ...world.connection.tokens, drop } })).run;
    await deleteAll();
    await runTick();
    expect(revocations()).toBe(2);
    expect(await statusOf(...tokens)).toEqual([401, 401]);
  });

  test("one failure does not hold up the other tokens", async () => {
    const tokens = [await world.connection.tokens.get(), await renew()];
    world.control.addFault({
      match: { kind: "token_revocation" },
      effect: { type: "answer", status: 502 },
      times: 1,
    });
    await deleteAll();
    await runTick();
    expect(revocations()).toBe(2);
    expect((await statusOf(...tokens)).toSorted()).toEqual([200, 401]);
  });

  test("after a 401 a deletion still revokes the other tokens that have not ended", async () => {
    const replaced = await world.connection.tokens.get();
    const refused = await renew();
    await revokeAtGithub(refused);
    expect(await world.sync()).toBe("token_refused");
    expect(await world.sync()).toBe("done");
    const inUse = await world.connection.tokens.get();
    expect(await statusOf(replaced, refused, inUse)).toEqual([200, 401, 200]);

    await deleteAll();
    await runTick();
    expect(await statusOf(replaced, inUse)).toEqual([401, 401]);
    // GitHub has refused the third one already.
    expect(revocations()).toBe(2);
  });
});

describe("the forgetter", () => {
  /** Its parts, without a tick. */
  function setUp(select: () => unknown, drop: InstallationTokens["drop"], end: () => unknown) {
    const rest = vi.fn(() => Promise.resolve().then(end));
    const forget = createTokenForgetter({
      ...contextOf({ gateway: { rest } as unknown as GithubGateway }),
      database: { select } as unknown as Database,
      tokens: { get: () => Promise.reject(new Error("not asked")), drop },
    });
    return {
      rest,
      forget: (generation: number) => forget(generation, new AbortController().signal),
    };
  }
  const drop = () => Promise.resolve(["marker-token"]);
  const noDatabase = () => {
    throw new Error("The database is away");
  };

  test("forgets the tokens once if it could not read the generation at its start", async () => {
    const { rest, forget } = setUp(noDatabase, drop, () => undefined);
    await forget(3);
    await forget(3);
    expect(rest).toHaveBeenCalledTimes(1);
  });

  test("asks for every token at once, so one without an answer delays no other", async () => {
    const answer = Promise.withResolvers<undefined>();
    const twoTokens = () => Promise.resolve(["marker-one", "marker-two"]);
    const { rest, forget } = setUp(noDatabase, twoTokens, () => answer.promise);
    let hasEnded = false;
    const forgetting = forget(3).then(() => {
      hasEnded = true;
    });
    await vi.waitUntil(() => rest.mock.calls.length > 0);
    // Whatever could still leave without an answer has left after this turn.
    await new Promise((resolve) => setImmediate(resolve));
    expect(rest).toHaveBeenCalledTimes(2);
    expect(hasEnded).toBe(false);
    answer.resolve(undefined);
    await forgetting;
  });

  test("sends the token as the credential of a request that is never repeated", async () => {
    const { rest, forget } = setUp(noDatabase, drop, () => undefined);
    await forget(3);
    expect(rest).toHaveBeenCalledWith(
      expect.objectContaining({
        route: "DELETE /installation/token",
        purpose: "revoke",
        credential: "marker-token",
        mayRetry: false,
      }),
    );
  });

  test.each([
    [new GatewayError("timeout"), "timeout"],
    [new Error("marker-token"), "unknown"],
  ])("never fails, and tells the log no text of an error: %o", async (error, code) => {
    const { forget } = setUp(noDatabase, drop, () => {
      throw error;
    });
    await expect(forget(3)).resolves.toBeUndefined();
    expect(failures()).toMatchObject([{ code }]);
    expect(isInLog("marker-token")).toBe(false);
  });

  test("the empty answer of GitHub fits", async () => {
    const { rest, forget } = setUp(noDatabase, drop, () => undefined);
    await forget(1);
    const [[request] = []] = rest.mock.calls as unknown as [{ schema: z.ZodType }][];
    expect(request?.schema.safeParse("").success).toBe(true);
  });
});
