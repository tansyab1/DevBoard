import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createLogger, logger } from "@/platform/logging";
import { ProblemError } from "@/platform/http/problem";
import { noContent, success } from "@/platform/http/respond";
import { integerText } from "@/platform/http/validate";
import { chunkedRequest, jsonRequest } from "@/tests/fixtures/http/requests";
import {
  deletionResult,
  excludedRepositories,
  REQUEST_ID,
  SERVER_TIME,
  usageEvent,
} from "@/tests/fixtures/http/samples";
import { expectContractResponse } from "@/tests/helpers/contract";
import { defineRoute } from "./define-route";
import { checkCsrf } from "./guards/csrf";
import { checkOwner } from "./guards/owner";
import { checkRateLimit } from "./guards/rate-limit";

vi.mock("./guards/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("./guards/csrf", () => ({ checkCsrf: vi.fn() }));
vi.mock("./guards/owner", () => ({ checkOwner: vi.fn() }));

const KB = 1_024;
const EVENTS = "/api/v1/usage-events";
const EXCLUDED = "/api/v1/excluded-repositories";
const DELETION = "/api/v1/instance/deletion/{deletionId}";
const WEBHOOK = "/api/webhooks/github";

const withParams = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });
const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(new URL(path, "http://localhost"), { headers });

const usageEventSchema = z.strictObject({
  event: z.literal("overview_viewed"),
  fields: z.strictObject({ appCount: z.int(), renderMs: z.int() }),
});
const postEvent = defineRoute({
  route: EVENTS,
  body: usageEventSchema,
  handler: () => noContent(),
});
const listExcluded = defineRoute({
  route: EXCLUDED,
  query: z.strictObject({ limit: integerText({ min: 1, max: 100 }).default(50) }),
  handler: () =>
    success(excludedRepositories, { serverTime: SERVER_TIME, nextCursor: null, total: 2 }),
});
const failingWith = (error: unknown) =>
  defineRoute({
    route: EXCLUDED,
    handler: () => {
      throw error;
    },
  });

let lines: Record<string, unknown>[] = [];

beforeEach(() => {
  lines = [];
  const capture = createLogger((line) => {
    lines.push(JSON.parse(line) as Record<string, unknown>);
  });
  vi.spyOn(logger, "child").mockImplementation((fields) => capture.child(fields));
  for (const guard of [checkRateLimit, checkCsrf, checkOwner]) {
    vi.mocked(guard).mockReset().mockResolvedValue(undefined);
  }
});

describe("answers", () => {
  it("a success has data and meta.serverTime", async () => {
    const answer = await listExcluded(get(EXCLUDED), withParams());

    expect(await answer.clone().json()).toEqual({
      data: excludedRepositories,
      meta: { serverTime: "2026-03-01T10:00:00.000Z", nextCursor: null, total: 2 },
    });
    await expectContractResponse(answer, { method: "GET", path: EXCLUDED, status: 200 });
  });

  it("gives the handler only checked input, the headers and the request ID", async () => {
    const handler = vi.fn(() => noContent());
    const route = defineRoute({
      route: DELETION,
      params: z.strictObject({ deletionId: z.uuid() }),
      query: z.strictObject({ limit: integerText({ min: 1, max: 9 }) }),
      body: usageEventSchema,
      handler,
    });
    const request = jsonRequest("/x?limit=3", usageEvent, { "X-Request-Id": REQUEST_ID });

    await route(request, withParams({ deletionId: REQUEST_ID }));

    expect(handler).toHaveBeenCalledExactlyOnceWith({
      params: { deletionId: REQUEST_ID },
      query: { limit: 3 },
      body: usageEvent,
      headers: request.headers,
      requestId: REQUEST_ID,
      log: expect.anything() as unknown,
    });
  });

  it("gives no input for which the route has no schema", async () => {
    const handler = vi.fn(() => noContent());
    const route = defineRoute({ route: "/github/setup", handler });

    await route(get("/github/setup?installation_id=1"), withParams({ appId: "x" }));

    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ params: undefined, query: undefined, body: undefined }),
    );
  });

  it.each([
    ["a success", () => listExcluded(get(EXCLUDED), withParams())],
    ["an answer without content", () => postEvent(jsonRequest(EVENTS, usageEvent), withParams())],
    ["a refusal", () => postEvent(jsonRequest(EVENTS, "{"), withParams())],
    ["an error", () => failingWith(new Error("x"))(get(EXCLUDED), withParams())],
  ])("sends Cache-Control: private, no-store with %s", async (_, call) => {
    const answer = await call();

    expect(answer.headers.get("cache-control")).toBe("private, no-store");
  });

  it("a handler cannot make its answer cacheable, and its other headers stay", async () => {
    const route = defineRoute({
      route: "/github/setup",
      handler: () => {
        const headers = new Headers({ "Cache-Control": "public, max-age=60", Location: "/a" });
        headers.append("Set-Cookie", "a=1");
        headers.append("Set-Cookie", "b=2");
        return new Response(null, { status: 303, headers });
      },
    });

    const answer = await route(get("/github/setup"), withParams());

    expect(answer.status).toBe(303);
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    expect(answer.headers.get("location")).toBe("/a");
    expect(answer.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  });
});

describe("refusals", () => {
  const refuse = async (request: Request, status: number) => {
    const answer = await postEvent(request, withParams());
    await expectContractResponse(answer, { method: "POST", path: EVENTS, status });
    return (await answer.json()) as Record<string, unknown>;
  };

  it("a body that is not JSON gives 400 malformed_json", async () => {
    expect(await refuse(jsonRequest(EVENTS, "{event"), 400)).toMatchObject({
      code: "malformed_json",
    });
  });

  it("valid JSON that breaks the schema gives 422 validation_failed", async () => {
    expect(await refuse(jsonRequest(EVENTS, "[]"), 422)).toMatchObject({
      code: "validation_failed",
    });
  });

  it("a form body gives 415", async () => {
    const request = new Request(`http://localhost${EVENTS}`, {
      method: "POST",
      body: new URLSearchParams({ event: "overview_viewed" }),
    });

    expect(await refuse(request, 415)).toMatchObject({ code: "unsupported_media_type" });
  });

  it("a body over 64 KB gives 413 and reading stops", async () => {
    const chunked = chunkedRequest(EVENTS, new Uint8Array(KB).fill(0x20));

    expect(await refuse(chunked.request, 413)).toMatchObject({ code: "payload_too_large" });
    expect(chunked.sent()).toBe(65);
    expect(chunked.isCancelled()).toBe(true);
  });

  it("unknown fields and repeated query parameters give 422", async () => {
    expect(await refuse(jsonRequest(EVENTS, { ...usageEvent, extra: 1 }), 422)).toMatchObject({
      errors: [{ field: "/extra", code: "unknown_field" }],
    });

    const answer = await listExcluded(get(`${EXCLUDED}?limit=1&limit=2`), withParams());
    await expectContractResponse(answer, { method: "GET", path: EXCLUDED, status: 422 });
    expect(await answer.json()).toMatchObject({ errors: [{ field: "limit", code: "repeated" }] });
  });

  it("a wrong path parameter gives 422", async () => {
    const route = defineRoute({
      route: DELETION,
      params: z.strictObject({ deletionId: z.uuid() }),
      handler: () => success(deletionResult, { serverTime: SERVER_TIME }),
    });

    const answer = await route(get("/x"), withParams({ deletionId: "'; DROP TABLE apps; --" }));

    await expectContractResponse(answer, { method: "GET", path: DELETION, status: 422 });
    expect(await answer.text()).not.toContain("DROP");
  });

  it("a problem of the handler reaches the client with the request ID", async () => {
    const answer = await failingWith(new ProblemError("not_found"))(
      get(EXCLUDED, { "X-Request-Id": REQUEST_ID }),
      withParams(),
    );

    expect(answer.status).toBe(404);
    expect(await answer.json()).toMatchObject({ code: "not_found", requestId: REQUEST_ID });
  });

  it.each([
    ["an error", new Error("marker: select * from apps")],
    ["a text", "marker"],
    ["nothing", undefined],
  ])("%s thrown inside a handler gives 500 without internals", async (_, thrown) => {
    const answer = await failingWith(thrown)(get(EXCLUDED), withParams());

    await expectContractResponse(answer, { method: "GET", path: EXCLUDED, status: 500 });
    const text = await answer.text();
    expect(text).not.toMatch(/marker|select|stack|\.ts/);
    expect(JSON.parse(text)).toMatchObject({ code: "internal_error" });
    expect(JSON.stringify(lines)).not.toMatch(/marker|select/);
  });

  it("a value that cannot be written as JSON gives 500", async () => {
    const route = defineRoute({
      route: EXCLUDED,
      handler: () => success({ count: 1n }, { serverTime: SERVER_TIME }),
    });

    expect((await route(get(EXCLUDED), withParams())).status).toBe(500);
  });
});

describe("guards", () => {
  /** The guards in the order of their calls, up to the one that refuses. */
  async function run(
    route: (request: Request, context: ReturnType<typeof withParams>) => Promise<Response>,
    request: Request,
    refusing?: "rate-limit" | "csrf" | "owner",
  ) {
    const calls: string[] = [];
    const guards = { "rate-limit": checkRateLimit, csrf: checkCsrf, owner: checkOwner };
    for (const [name, guard] of Object.entries(guards)) {
      vi.mocked(guard).mockImplementation(() => {
        calls.push(name);
        if (name === refusing) throw new ProblemError("unauthenticated");
        return Promise.resolve();
      });
    }
    const answer = await route(request, withParams());
    return { calls, status: answer.status };
  }
  const handler = vi.fn(() => noContent());
  const ownerRoute = defineRoute({ route: EVENTS, body: usageEventSchema, handler });
  const publicRoute = defineRoute({ route: "/healthz", access: "public", handler });
  const withMethod = (method: string) => new Request("http://localhost/", { method });

  beforeEach(() => handler.mockClear());

  it("run in the order rate limit, CSRF, owner, before the body is read", async () => {
    const chunked = chunkedRequest(EVENTS, new Uint8Array(KB));

    expect(await run(ownerRoute, chunked.request, "owner")).toEqual({
      calls: ["rate-limit", "csrf", "owner"],
      status: 401,
    });
    expect(chunked.sent()).toBe(0);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    ["rate-limit", ["rate-limit"]],
    ["csrf", ["rate-limit", "csrf"]],
  ] as const)("nothing runs after a refusal by %s", async (refusing, calls) => {
    expect(await run(ownerRoute, jsonRequest(EVENTS, usageEvent), refusing)).toEqual({
      calls,
      status: 401,
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(["GET", "HEAD", "OPTIONS"])("%s needs no CSRF check", async (method) => {
    const route = defineRoute({ route: EXCLUDED, handler });

    expect((await run(route, withMethod(method))).calls).toEqual(["rate-limit", "owner"]);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE", "PROPFIND"])("%s needs one", async (method) => {
    const route = defineRoute({ route: EXCLUDED, handler });

    expect((await run(route, withMethod(method))).calls).toEqual(["rate-limit", "csrf", "owner"]);
  });

  it("a public route has no owner check, but keeps the others", async () => {
    expect((await run(publicRoute, withMethod("GET"))).calls).toEqual(["rate-limit"]);
    expect((await run(publicRoute, withMethod("POST"))).calls).toEqual(["rate-limit", "csrf"]);
  });

  it("get the request, the template, the request ID and a logger", async () => {
    const request = get(EXCLUDED, { "X-Request-Id": REQUEST_ID });

    await listExcluded(request, withParams());

    for (const guard of [checkRateLimit, checkOwner]) {
      expect(guard).toHaveBeenCalledExactlyOnceWith({
        request,
        route: EXCLUDED,
        requestId: REQUEST_ID,
        log: expect.anything() as unknown,
      });
    }
  });

  it("a guard that fails refuses the request", async () => {
    vi.mocked(checkOwner).mockRejectedValue(new Error("no database"));

    expect((await listExcluded(get(EXCLUDED), withParams())).status).toBe(500);
  });

  it("the route tells who may use it", () => {
    expect(ownerRoute.access).toBe("owner");
    expect(publicRoute.access).toBe("public");
  });
});

describe("routes with a signature", () => {
  const verifySignature = vi.fn();
  const handler = vi.fn(() => new Response(null, { status: 202 }));
  const webhook = defineRoute({
    route: WEBHOOK,
    access: "signature",
    verifySignature,
    body: z.looseObject({}),
    handler,
  });

  beforeEach(() => {
    verifySignature.mockReset();
    handler.mockClear();
  });

  it("check the raw bytes and need no owner and no CSRF check", async () => {
    const answer = await webhook(jsonRequest(WEBHOOK, '{ "a":1 }'), withParams());

    await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 202 });
    const [input] = verifySignature.mock.calls[0] as [{ rawBody: Uint8Array; headers: Headers }];
    expect(new TextDecoder().decode(input.rawBody)).toBe('{ "a":1 }');
    expect(input.headers.get("content-type")).toBe("application/json");
    expect(checkRateLimit).toHaveBeenCalledOnce();
    expect(checkCsrf).not.toHaveBeenCalled();
    expect(checkOwner).not.toHaveBeenCalled();
  });

  it("refuse a wrong signature before they parse the body", async () => {
    verifySignature.mockRejectedValue(new ProblemError("invalid_signature"));

    const answer = await webhook(jsonRequest(WEBHOOK, "{"), withParams());

    await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 401 });
    expect(handler).not.toHaveBeenCalled();
  });

  it("read up to 5 MB, and no more", async () => {
    const large = chunkedRequest(WEBHOOK, new Uint8Array(KB).fill(0x20), { parts: 5 * KB });
    expect((await webhook(large.request, withParams())).status).toBe(400);
    expect(large.isCancelled()).toBe(false);

    const tooLarge = chunkedRequest(WEBHOOK, new Uint8Array(KB).fill(0x20));
    const answer = await webhook(tooLarge.request, withParams());
    await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 413 });
    expect(tooLarge.sent()).toBe(5 * KB + 1);
  });
});

describe("request log", () => {
  it("each request writes one log line with method, route template, status and requestId", async () => {
    await listExcluded(
      get(`${EXCLUDED}?limit=5&marker-query=1`, {
        "X-Request-Id": REQUEST_ID,
        Referer: "https://marker.test/",
      }),
      withParams(),
    );

    expect(lines).toEqual([
      {
        level: "info",
        time: expect.any(String) as unknown,
        msg: "request",
        requestId: REQUEST_ID,
        method: "GET",
        route: EXCLUDED,
        status: 422,
        durationMs: expect.any(Number) as unknown,
      },
    ]);
    expect(JSON.stringify(lines)).not.toContain("marker");
  });

  it("replaces a request ID that is not a UUID, and answers with the same new one", async () => {
    const answer = await postEvent(
      jsonRequest(EVENTS, "{", { "X-Request-Id": "marker" }),
      withParams(),
    );

    const { requestId } = (await answer.json()) as { requestId: string };
    expect(requestId).toMatch(/^[\da-f-]{36}$/);
    expect(lines).toMatchObject([{ requestId, status: 400 }]);
  });

  it("a failed request writes one line of level error, with class and place only", async () => {
    await failingWith(new TypeError("marker"))(get(EXCLUDED), withParams());

    expect(lines).toMatchObject([
      { level: "error", status: 500, route: EXCLUDED, err: { class: "TypeError" } },
    ]);
    expect(JSON.stringify(lines)).not.toContain("marker");
  });

  it("logs the cause of a problem with a 5xx status", async () => {
    const cause = Object.assign(new Error("marker"), { code: "40P01" });

    await failingWith(new ProblemError("rolled_back", { cause }))(get(EXCLUDED), withParams());

    expect(lines).toMatchObject([{ level: "error", status: 503, err: { sqlState: "40P01" } }]);
  });
});

describe("definition", () => {
  it("fails at once for a schema that would drop unknown fields in silence", () => {
    expect(() =>
      defineRoute({
        route: EVENTS,
        body: z.object({ event: z.string() }),
        handler: () => noContent(),
      }),
    ).toThrow(/z\.strictObject/);
  });
});
