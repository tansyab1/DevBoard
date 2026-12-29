import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Database } from "@/platform/db";
import { createLogger } from "@/platform/logging";
import { GatewayError, type GithubRequest } from "./gateway";
import { createProbe } from "./probe";
import { TokenError } from "./tokens";

/* The database, the gateway and the fake GitHub are in tests/integration/gateway.test.ts. */

type Send = (request: GithubRequest, onSent?: () => void) => Promise<unknown>;

const request = {
  route: "GET /repos/{owner}/{repo}",
  purpose: "scheduled",
  schema: z.unknown(),
  repository: { appId: "a", owner: "octo", name: "one" },
  validator: { etag: '"a"' },
} as unknown as GithubRequest;
const OTHER = { appId: "b", owner: "octo", name: "two" };

const send = vi.fn<Send>();
/** The waits that are open. `end` lets one pass, `stop` is the stop of the worker. */
let waits: { ms: number; end: () => void; stop: (error: Error) => void; signal?: AbortSignal }[];

beforeEach(() => {
  waits = [];
  send.mockReset().mockResolvedValue("answer");
});

const probe = () =>
  createProbe({
    database: {} as Database,
    clock: {
      now: () => 0,
      wait: (ms, signal) =>
        new Promise((end, stop) => {
          waits.push({ ms, end, stop, ...(signal && { signal }) });
          signal?.addEventListener("abort", () => stop(signal.reason as Error));
        }),
    },
    random: () => 0,
    log: createLogger(() => {}),
    onResume: () => {},
    send,
  });
/** As the gateway: it fails with the reason of the signal. `isSent`: after the request has left. */
const waitForSignal =
  (isSent: boolean): Send =>
  ({ signal }, onSent) => {
    if (isSent) onSent?.();
    return new Promise((_resolve, reject) =>
      signal?.addEventListener("abort", () => reject(signal.reason as Error)),
    );
  };

test("the question goes to the other repository, without the validator of the first", async () => {
  await expect(probe().ask(request, OTHER)).resolves.toBe(true);
  const [sent] = send.mock.calls[0] ?? [];
  expect(sent).toMatchObject({ route: "GET /repos/{owner}/{repo}", repository: OTHER });
  expect(sent).not.toHaveProperty("validator", expect.anything());
});

test("a request without a repository is sent again as it is", async () => {
  const query = { operation: "Viewer", query: "query", purpose: "reconcile", schema: z.unknown() };
  await probe().ask(query as GithubRequest);
  expect(send.mock.calls[0]?.[0]).toMatchObject(query);
  expect(send.mock.calls[0]?.[0].repository).toBeUndefined();
});

test("rate_limit is asked with its own request", async () => {
  await expect(probe().askRateLimit()).resolves.toBe(true);
  expect(send.mock.calls[0]?.[0]).toMatchObject({ route: "GET /rate_limit" });
});

describe("what a failure says about GitHub", () => {
  test.each([
    ["not found", new GatewayError("not_found", { status: 404 })],
    ["a refused token", new GatewayError("token_refused", { status: 401 })],
    ["another form", new GatewayError("invalid_response", { status: 200 })],
    ["an answer that is too large", new GatewayError("invalid_response")],
    ["errors of GraphQL", new GatewayError("graphql_errors", { status: 200 })],
    ["a limit in this answer", new GatewayError("rate_limited", { status: 429 })],
    ["no token, with a status", new TokenError("refused", 404)],
    ["a token with other permissions", new TokenError("wrong_permissions")],
    ["a token answer of another form", new TokenError("invalid_answer")],
  ])("an answer: %s", async (_name, error) => {
    send.mockRejectedValue(error);
    await expect(probe().ask(request, OTHER)).resolves.toBe(true);
  });

  test.each([
    ["network", new GatewayError("network")],
    ["timeout", new GatewayError("timeout")],
    ["5xx", new GatewayError("server_error", { status: 502 })],
    ["a request that cannot be built for this app", new GatewayError("invalid_request")],
  ])("no answer: %s", async (_name, error) => {
    send.mockRejectedValue(error);
    await expect(probe().ask(request, OTHER)).resolves.toBe(false);
  });

  test.each([
    ["no room in the budget", new GatewayError("no_budget")],
    ["an earlier limit", new GatewayError("rate_limited")],
    ["the database is out", new Error("connect ECONNREFUSED")],
    ["too many permissions", new TokenError("excess_permissions")],
    ["no installation", new TokenError("not_connected")],
    ["a connection that changes", new TokenError("connection_changed")],
  ])("nothing, because nobody could be asked: %s", async (_name, error) => {
    send.mockRejectedValue(error);
    await expect(probe().ask(request, OTHER)).rejects.toBe(error);
    await expect(probe().askRateLimit()).rejects.toBe(error);
  });
});

describe("the time limit, which is shorter than that of the breaker", () => {
  test("a request that was sent has got no answer", async () => {
    send.mockImplementation(waitForSignal(true));
    const asking = probe().ask(request, OTHER);
    expect(waits.map(({ ms }) => ms)).toEqual([40_000]);
    waits[0]?.end();
    await expect(asking).resolves.toBe(false);
  });

  test("one that was not sent says nothing", async () => {
    send.mockImplementation(waitForSignal(false));
    const asking = probe().askRateLimit();
    waits[0]?.end();
    await expect(asking).rejects.toMatchObject({ code: "probe_limit" });
  });

  test("the stop of the worker says nothing, also about a request that was sent", async () => {
    send.mockImplementation(waitForSignal(true));
    const asking = probe().ask(request, OTHER);
    const stopped = new Error("stopped");
    waits[0]?.stop(stopped);
    await expect(asking).rejects.toBe(stopped);
  });

  test("the breaker can give it up", async () => {
    send.mockImplementation(waitForSignal(true));
    const deadline = new AbortController();
    const reason = new Error("deadline");
    const all = [
      probe().ask({ ...request, signal: deadline.signal }, OTHER),
      probe().askRateLimit(deadline.signal),
    ];
    deadline.abort(reason);
    for (const asking of all) await expect(asking).rejects.toBe(reason);
  });

  test("no timer is left after an answer", async () => {
    await probe().ask(request, OTHER);
    expect(waits[0]?.signal?.aborted).toBe(true);
  });
});
