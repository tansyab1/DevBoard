import { beforeEach, describe, expect, it, vi } from "vitest";
import { defineRoute } from "@/app/api/_route/define-route";
import { checkRateLimit } from "@/app/api/_route/guards/rate-limit";
import { logger } from "@/platform/logging";
import { expectContractResponse } from "@/tests/helpers/contract";
import { REQUEST_ID } from "@/tests/fixtures/http/samples";
import { clientKeyFrom } from "./client-ip";
import { noContent } from "./respond";
import { createRateLimiter, RATE_LIMITS, rateLimitGroupOf } from "./rate-limit";

vi.mock("@/platform/config", () => ({ getConfig: () => ({ trustedProxyHops: 1 }) }));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const SIGN_IN = "/auth/github/start";
const CLIENT = "192.0.2.9";
const OTHER = "192.0.2.10";

/** A limiter with a clock that only the test moves. */
function limiterAt({ maxClients }: { maxClients?: number } = {}) {
  let time = 5_000;
  const limiter = createRateLimiter({ now: () => time, ...(maxClients && { maxClients }) });
  return {
    ...limiter,
    wait: (ms: number) => {
      time += ms;
    },
    /** How many of `count` requests are let through. */
    allowed: (count: number, client = CLIENT, group: keyof typeof RATE_LIMITS = "auth") =>
      Array.from({ length: count }, () => limiter.take(group, client)).filter(
        (retryAfter) => retryAfter === undefined,
      ).length,
  };
}

describe("the limits of architecture §8", () => {
  it.each([
    ["auth", 10],
    ["sync_and_import", 10],
    ["purge_and_deletion", 5],
    ["deletion_status", 20],
    ["other_changes", 60],
    ["reads", 300],
    ["webhooks", 600],
  ] as const)("group %s lets %i requests a minute through", (group, limit) => {
    const { allowed } = limiterAt();

    expect(allowed(limit + 5, CLIENT, group)).toBe(limit);
  });

  it("pages have a counter of their own with the limit of the reads", () => {
    const { take, allowed } = limiterAt();
    const pages = () => take("pages", CLIENT) === undefined;

    expect(allowed(300, CLIENT, "reads")).toBe(300);
    expect(Array.from({ length: 305 }, pages).filter(Boolean)).toHaveLength(300);
  });

  it("has no other group", () => {
    expect(Object.keys(RATE_LIMITS)).toHaveLength(7);
  });

  it.each([
    ["GET", "/auth/github/start", "auth"],
    ["GET", "/auth/github/callback", "auth"],
    ["POST", "/api/v1/sync-runs", "sync_and_import"],
    ["POST", "/api/v1/sync-runs/{runId}/retry", "sync_and_import"],
    ["POST", "/api/v1/imports", "sync_and_import"],
    ["POST", "/api/v1/github-connection/checks", "sync_and_import"],
    ["POST", "/api/v1/apps/{appId}/purge", "purge_and_deletion"],
    ["POST", "/api/v1/instance/deletion", "purge_and_deletion"],
    ["GET", "/api/v1/instance/deletion/{deletionId}", "deletion_status"],
    ["PATCH", "/api/v1/apps/{appId}", "other_changes"],
    ["DELETE", "/api/v1/excluded-repositories/{githubRepoId}", "other_changes"],
    ["PUT", "/api/v1/inbox-items/{itemId}/dismissal", "other_changes"],
    ["DELETE", "/api/v1/inbox-items/{itemId}/dismissal", "other_changes"],
    ["PATCH", "/api/v1/settings", "other_changes"],
    ["POST", "/api/v1/usage-events", "other_changes"],
    ["DELETE", "/api/v1/sessions", "other_changes"],
    ["DELETE", "/api/v1/session", "other_changes"],
    ["GET", "/api/v1/apps", "reads"],
    ["GET", "/api/v1/apps/{appId}/attention", "reads"],
    ["GET", "/api/v1/excluded-repositories", "reads"],
    ["GET", "/api/v1/inbox-items", "reads"],
    ["GET", "/api/v1/sync-status", "reads"],
    ["GET", "/api/v1/sync-runs/{runId}", "reads"],
    ["GET", "/api/v1/github-connection", "reads"],
    ["GET", "/api/v1/import-preview", "reads"],
    ["GET", "/api/v1/settings", "reads"],
    ["GET", "/api/v1/rate-limits", "reads"],
    ["GET", "/github/setup", "reads"],
    ["GET", "/healthz", "reads"],
    ["GET", "/readyz", "reads"],
    ["POST", "/api/webhooks/github", "webhooks"],
  ] as const)("%s %s counts in the group %s", (method, route, group) => {
    expect(rateLimitGroupOf(route, method)).toBe(group);
  });

  it("HEAD counts like GET, and an unusual method counts as a change", () => {
    expect(rateLimitGroupOf("/api/v1/settings", "HEAD")).toBe("reads");
    expect(rateLimitGroupOf("/api/v1/settings", "PROPFIND")).toBe("other_changes");
  });

  it("no method leads out of a group that covers the whole path", () => {
    expect(rateLimitGroupOf("/api/v1/instance/deletion", "GET")).toBe("purge_and_deletion");
    expect(rateLimitGroupOf("/auth/github/start", "POST")).toBe("auth");
  });

  it("a route outside the contract does not compile, and gets no group", () => {
    // @ts-expect-error -- the table has a group for each path of the contract, and for no other.
    expect(() => rateLimitGroupOf("/api/v1/other", "GET")).toThrow(TypeError);
    // @ts-expect-error -- the same for a name that every object has.
    expect(() => rateLimitGroupOf("constructor", "GET")).toThrow(TypeError);
  });
});

describe("counting", () => {
  it("each group has its own counter", () => {
    const { allowed } = limiterAt();
    allowed(10, CLIENT, "auth");

    expect(allowed(1, CLIENT, "auth")).toBe(0);
    expect(allowed(10, CLIENT, "sync_and_import")).toBe(10);
  });

  it("each client has its own counter", () => {
    const { allowed } = limiterAt();
    allowed(10);

    expect(allowed(10, OTHER)).toBe(10);
  });

  it("tells how long to wait, and lets the next request through then", () => {
    const { take, wait, allowed } = limiterAt();
    allowed(1);
    wait(20 * SECOND);
    allowed(9);

    expect(take("auth", CLIENT)).toBe(40);
    wait(40 * SECOND - 1);
    expect(take("auth", CLIENT)).toBe(1);
    wait(1);
    expect(allowed(2)).toBe(1);
  });

  it("lets no minute hold more than the limit, also across a full minute", () => {
    const { wait, allowed } = limiterAt();
    wait(MINUTE - SECOND);
    allowed(10);
    wait(2 * SECOND);

    expect(allowed(10)).toBe(0);
  });

  it("refused requests do not make the wait longer", () => {
    const { wait, allowed } = limiterAt();
    allowed(10);
    wait(MINUTE / 2);
    allowed(1_000);
    wait(MINUTE / 2);

    expect(allowed(10)).toBe(10);
  });
});

describe("a full store", () => {
  const strangers = (count: number) =>
    Array.from({ length: count }, (_, index) => `198.51.100.${String(index)}`);

  it("holds no more clients than allowed, and forgets each one after a minute", () => {
    const { take, wait, size } = limiterAt({ maxClients: 3 });
    for (const client of strangers(50)) take("auth", client);
    expect(size()).toBe(3);

    wait(MINUTE);
    take("auth", CLIENT);

    expect(size()).toBe(1);
  });

  it("does not reset the limit of a client that it knows", () => {
    const { take, allowed } = limiterAt({ maxClients: 3 });
    allowed(10);
    for (const client of strangers(50)) take("auth", client);

    expect(allowed(1)).toBe(0);
  });

  it("gives all further clients one shared limit", () => {
    const { allowed } = limiterAt({ maxClients: 1 });
    allowed(1);

    const total = strangers(50).reduce((sum, client) => sum + allowed(1, client), 0);

    expect(total).toBe(10);
  });

  it("a client that used the shared limit gets no second one when there is room again", () => {
    const { wait, allowed } = limiterAt({ maxClients: 1 });
    allowed(1);
    wait(MINUTE - SECOND);
    expect(allowed(20, OTHER)).toBe(10);
    wait(SECOND);

    expect(allowed(20, OTHER)).toBe(0);
    wait(MINUTE - SECOND);
    expect(allowed(20, OTHER)).toBe(10);
  });

  it("does not touch the other groups", () => {
    const { take, allowed } = limiterAt({ maxClients: 1 });
    for (const client of strangers(50)) take("auth", client);

    expect(allowed(300, CLIENT, "reads")).toBe(300);
  });
});

describe("separate memories for IPv4 and IPv6", () => {
  const MEMORY = 5_000;
  const SHARED = RATE_LIMITS.auth;
  const keyOf = (address?: string) =>
    clientKeyFrom(new Headers(address === undefined ? {} : { "X-Forwarded-For": address }), 1);
  const ipv4 = (index: number) => keyOf(`198.18.${String(index >> 8)}.${String(index & 0xff)}`);
  const ipv6 = (index: number) => keyOf(`2001:db8:1:${index.toString(16)}::1`);

  /** Fills the memory for sign-in, and then the counter that all further clients share. */
  function flood({ take }: ReturnType<typeof limiterAt>, clientAt: (index: number) => string) {
    for (let index = 0; index < MEMORY + SHARED; index += 1) take("auth", clientAt(index));
    expect(take("auth", clientAt(MEMORY + SHARED))).toBe(60);
  }

  it("5,000 IPv6 networks do not take the place of an IPv4 client", () => {
    const limiter = limiterAt();
    flood(limiter, ipv6);

    expect(limiter.allowed(11, keyOf(CLIENT))).toBe(10);
    expect(limiter.allowed(11, keyOf(OTHER))).toBe(10);
  });

  it("and the reverse", () => {
    const limiter = limiterAt();
    flood(limiter, ipv4);

    expect(limiter.allowed(11, keyOf("2001:db8:2:1::1"))).toBe(10);
    expect(limiter.allowed(11, keyOf("2001:db8:2:2::1"))).toBe(10);
  });

  it("a client without a trusted address keeps its shared counter", () => {
    const limiter = limiterAt();
    flood(limiter, ipv4);
    flood(limiter, ipv6);

    expect(limiter.allowed(6, keyOf())).toBe(6);
    expect(limiter.allowed(6, keyOf("not an address"))).toBe(4);
  });

  it.each(["::ffff:192.0.2.9", "::ffff:c000:209"])(
    "%s is an IPv4 client, and shares the counter of its dotted form",
    (mapped) => {
      const limiter = limiterAt();
      flood(limiter, ipv6);

      expect(limiter.allowed(6, keyOf(mapped))).toBe(6);
      expect(limiter.allowed(6, keyOf(CLIENT))).toBe(4);
    },
  );

  it("remembers at most 5,000 clients of each kind, and forgets them all after a minute", () => {
    const limiter = limiterAt();
    flood(limiter, ipv4);
    flood(limiter, ipv6);
    limiter.take("auth", keyOf());
    expect(limiter.size()).toBe(2 * MEMORY + 1);

    limiter.wait(MINUTE);
    for (const client of [keyOf(CLIENT), ipv6(0), keyOf()]) limiter.take("auth", client);

    expect(limiter.size()).toBe(3);
  });
});

it("does not keep the process alive", () => {
  const timers = [vi.spyOn(globalThis, "setTimeout"), vi.spyOn(globalThis, "setInterval")];

  createRateLimiter().take("auth", CLIENT);

  for (const timer of timers) expect(timer).not.toHaveBeenCalled();
});

describe("a route made with defineRoute", () => {
  const handler = vi.fn(() => noContent());
  const signIn = defineRoute({ route: SIGN_IN, access: "public", handler });
  const audit = vi.fn();
  const context = { params: Promise.resolve({}) };
  const send = (forwardedFor: string) =>
    signIn(
      new Request("http://localhost/", {
        headers: { "X-Forwarded-For": forwardedFor, "X-Request-Id": REQUEST_ID },
      }),
      context,
    );
  const sendTen = async (forwardedFor: (index: number) => string) => {
    for (let index = 0; index < 10; index += 1) {
      const { status } = await send(forwardedFor(index));
      expect(status).toBe(204);
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    handler.mockClear();
    audit.mockClear();
    vi.spyOn(logger, "audit").mockImplementation(audit);
    const silent = { info: () => {}, error: () => {} };
    vi.spyOn(logger, "child").mockReturnValue(silent as unknown as typeof logger);
    return () => vi.useRealTimers();
  });

  it("the 11th sign-in request gets 429 with Retry-After", async () => {
    await sendTen(() => "203.0.113.1");

    const answer = await send("203.0.113.1");

    expect(answer.headers.get("Retry-After")).toBe("60");
    await expectContractResponse(answer, { method: "GET", path: SIGN_IN, status: 429 });
    expect(handler).toHaveBeenCalledTimes(10);
    vi.advanceTimersByTime(MINUTE);
    expect((await send("203.0.113.1")).status).toBe(204);
  });

  it("a route made with defineRoute answers 429 for a change before the CSRF and owner checks", async () => {
    const route = "/api/v1/github-connection/checks";
    const start = defineRoute({ route, handler });
    const headers = { "X-Forwarded-For": "203.0.113.2" };
    const post = () =>
      start(new Request("http://localhost/", { method: "POST", headers }), context);
    for (let index = 0; index < 10; index += 1) await post();

    await expectContractResponse(await post(), { method: "POST", path: route, status: 429 });
    expect(handler).not.toHaveBeenCalled();
  });

  it("forged X-Forwarded-For values are ignored", async () => {
    await sendTen((index) => `198.51.100.${String(index)}, 203.0.113.3`);

    expect((await send("198.51.100.99, 203.0.113.3")).status).toBe(429);
  });

  it("a refused request records one rate_limit_hit security event", async () => {
    await sendTen(() => "203.0.113.4");
    expect(audit).not.toHaveBeenCalled();

    await send("203.0.113.4");

    expect(audit).toHaveBeenCalledExactlyOnceWith("security event", {
      action: "rate_limit_hit",
      actor: "unverified",
      result: "refused",
      group: "auth",
      requestId: REQUEST_ID,
    });
    expect(JSON.stringify(audit.mock.calls)).not.toContain("203.0.113.4");
  });

  it.each(["/healthz", "/readyz"] as const)(
    "%s has a counter apart from the other reads, with the same limit",
    async (path) => {
      // One client for each case, because the counters live as long as the module.
      const headers = { "X-Forwarded-For": path === "/healthz" ? "203.0.113.5" : "203.0.113.6" };
      const senderOf = (route: typeof path | "/api/v1/settings") => {
        const answer = defineRoute({ route, access: "public", handler });
        return () => answer(new Request("http://localhost/", { headers }), context);
      };
      const reads = senderOf("/api/v1/settings");
      const probe = senderOf(path);
      for (let index = 0; index < 300; index += 1) await reads();
      expect((await reads()).status).toBe(429);
      audit.mockClear();

      for (let index = 0; index < 300; index += 1) expect((await probe()).status).toBe(204);
      expect(audit).not.toHaveBeenCalled();
      expect((await probe()).status).toBe(429);

      expect(audit).toHaveBeenCalledExactlyOnceWith(
        "security event",
        expect.objectContaining({ action: "rate_limit_hit", group: "reads" }),
      );
    },
  );

  it("a route outside the contract is refused", async () => {
    const input = { request: new Request("http://localhost/"), requestId: REQUEST_ID, log: logger };
    const route = "/api/v1/other" as typeof SIGN_IN;

    await expect(checkRateLimit({ ...input, route })).rejects.toThrow(TypeError);
  });
});
