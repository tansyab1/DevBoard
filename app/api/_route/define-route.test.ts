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
import { defineRoute, type UncheckedQuery } from "./define-route";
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
  }, "debug");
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

describe("access that got past the types", () => {
  const define = (definition: object) => () =>
    defineRoute({ route: EXCLUDED, handler: () => noContent(), ...definition });

  it.each(["Owner", "private", "", "PUBLIC", " public", null, true, ["public"]])(
    "fails at load for the unknown access %j",
    (access) => {
      expect(define({ access })).toThrow(/access/);
    },
  );

  it.each([
    ["no check of the signature", { verifySignature: undefined }],
    ["no header", { signatureHeader: "" }],
    ["no test of the configuration", { isConfigured: undefined }],
  ])("fails at load for a signature route with %s", (_, change) => {
    expect(define({ ...signed, ...change })).toThrow(/signature/);
  });

  it("fails at load when a signature check stands on another route, where it never runs", () => {
    expect(define({ access: "public", verifySignature: () => true })).toThrow(/signature/);
  });

  it("a definition that changes later keeps its owner check", async () => {
    const definition = { route: EXCLUDED, handler: () => noContent() } as const;
    const route = defineRoute(definition);
    Object.assign(definition, { access: "public" });

    await route(get(EXCLUDED), withParams());

    expect(checkOwner).toHaveBeenCalledOnce();
  });

  it.each([
    ["false", false],
    ["an answer", new Response()],
  ])("a guard that returns %s instead of throwing lets nobody in", async (_, result) => {
    vi.mocked(checkOwner).mockResolvedValue(result as unknown as undefined);

    expect((await listExcluded(get(EXCLUDED), withParams())).status).toBe(500);
  });
});

const verifySignature = vi.fn<(input: object) => boolean | Promise<boolean>>();
const isConfigured = vi.fn(() => true);
const signed = {
  access: "signature",
  signatureHeader: "X-Hub-Signature-256",
  isConfigured,
  verifySignature,
} as const;

describe("routes with a signature", () => {
  const handler = vi.fn(() => new Response(null, { status: 202 }));
  const webhook = defineRoute({
    ...signed,
    route: WEBHOOK,
    body: z.looseObject({}),
    handler,
  });
  const SIGNATURE = { "X-Hub-Signature-256": "sha256=fake", "X-Request-Id": REQUEST_ID };
  const deliver = (body = '{ "a":1 }', headers: Record<string, string> = SIGNATURE) =>
    webhook(jsonRequest(WEBHOOK, body, headers), withParams());
  const audit = vi.fn();
  const refusal = (reason: string) => [
    "security event",
    {
      action: "webhook_refusal",
      requestId: REQUEST_ID,
      actor: "unverified",
      result: "refused",
      reason,
    },
  ];

  beforeEach(() => {
    verifySignature.mockReset().mockReturnValue(true);
    isConfigured.mockReset().mockReturnValue(true);
    handler.mockClear();
    audit.mockReset();
    vi.spyOn(logger, "audit").mockImplementation(audit);
  });

  it("check the raw bytes and need no owner and no CSRF check", async () => {
    const answer = await deliver();

    await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 202 });
    expect(verifySignature).toHaveBeenCalledExactlyOnceWith({
      signature: "sha256=fake",
      rawBody: expect.any(Uint8Array) as unknown,
      requestId: REQUEST_ID,
    });
    const [input] = verifySignature.mock.calls[0] as [{ rawBody: Uint8Array }];
    expect(new TextDecoder().decode(input.rawBody)).toBe('{ "a":1 }');
    expect(checkRateLimit).toHaveBeenCalledOnce();
    expect(checkCsrf).not.toHaveBeenCalled();
    expect(checkOwner).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it.each([false, undefined, null, 1, "true", {}])(
    "only true lets a delivery in, and not %j",
    async (result) => {
      verifySignature.mockReturnValue(result as boolean);

      // The body is not valid JSON, which must not be noticed before the signature.
      const answer = await deliver("{");

      await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 401 });
      expect(await answer.json()).toMatchObject({ code: "invalid_signature" });
      expect(handler).not.toHaveBeenCalled();
      expect(audit.mock.calls).toEqual([refusal("wrong_signature")]);
    },
  );

  it("a check that throws invalid_signature refuses and is recorded in the same way", async () => {
    verifySignature.mockRejectedValue(new ProblemError("invalid_signature"));

    expect((await deliver()).status).toBe(401);
    expect(audit.mock.calls).toEqual([refusal("wrong_signature")]);
  });

  it("a check that fails gives 500 and is no refusal of the sender", async () => {
    verifySignature.mockRejectedValue(new Error("marker"));

    expect((await deliver()).status).toBe(500);
    expect(handler).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it.each([
    ["no signature", {}],
    ["an empty signature", { "X-Hub-Signature-256": "" }],
  ])("refuse %s before the body is read", async (_, headers) => {
    const chunked = chunkedRequest(WEBHOOK, new Uint8Array(KB), {
      headers: { "X-Request-Id": REQUEST_ID, ...headers },
    });

    const answer = await webhook(chunked.request, withParams());

    await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 401 });
    expect(chunked.sent()).toBe(0);
    expect(verifySignature).not.toHaveBeenCalled();
    expect(audit.mock.calls).toEqual([refusal("missing_signature")]);
  });

  it("read up to 5 MB, and no more", async () => {
    const part = new Uint8Array(KB).fill(0x20);
    const large = chunkedRequest(WEBHOOK, part, { parts: 5 * KB, headers: SIGNATURE });
    expect((await webhook(large.request, withParams())).status).toBe(400);
    expect(large.isCancelled()).toBe(false);
    expect(audit).not.toHaveBeenCalled();

    const tooLarge = chunkedRequest(WEBHOOK, part, { headers: SIGNATURE });
    const answer = await webhook(tooLarge.request, withParams());
    await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 413 });
    expect(tooLarge.sent()).toBe(5 * KB + 1);
    expect(audit.mock.calls).toEqual([refusal("too_large")]);
  });

  describe("whose sender stops in the middle of the body", () => {
    const stalled = () => {
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => controller.enqueue(new Uint8Array(1)),
      });
      const headers = { "Content-Type": "application/json", ...SIGNATURE };
      const init = { method: "POST", headers, body, duplex: "half" } as RequestInit;
      return webhook(new Request(new URL(WEBHOOK, "http://localhost"), init), withParams());
    };

    beforeEach(() => {
      vi.useFakeTimers();
      return () => vi.useRealTimers();
    });

    it("answer 400 after 10 seconds, and record nothing", async () => {
      const answering = stalled();
      await vi.advanceTimersByTimeAsync(10_000);
      const answer = await answering;

      await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 400 });
      expect(answer.headers.get("Connection")).toBe("close");
      expect(verifySignature).not.toHaveBeenCalled();
      expect(audit).not.toHaveBeenCalled();
    });

    it("answer 429 to the oldest when there are too many, and still take a delivery", async () => {
      const answering = Array.from({ length: 8 }, stalled);
      await vi.advanceTimersByTimeAsync(0);

      expect((await deliver()).status).toBe(202);

      const answer = (await answering[0]) as Response;
      await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 429 });
      expect(answer.headers.get("Retry-After")).toBe("10");
      expect(audit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10_000);
      await Promise.all(answering);
    });
  });

  it("answer 404 without a secret, read nothing and record nothing", async () => {
    isConfigured.mockReturnValue(false);
    const chunked = chunkedRequest(WEBHOOK, new Uint8Array(KB));

    const answer = await webhook(chunked.request, withParams());

    await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 404 });
    expect(chunked.sent()).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("a handler without a usable answer", () => {
  const used = async () => {
    const answer = new Response("marker");
    await answer.text();
    return answer;
  };

  it.each<[string, () => unknown]>([
    ["nothing", () => undefined],
    ["a plain object", () => ({ status: 200 })],
    ["Response.error()", () => Response.error()],
    ["an answer that was already read", used],
  ])("gives 500 with a problem, no-store and one log line for %s", async (_, handler) => {
    const route = defineRoute({ route: EXCLUDED, handler: handler as () => Response });

    const answer = await route(get(EXCLUDED), withParams());

    await expectContractResponse(answer, { method: "GET", path: EXCLUDED, status: 500 });
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    expect(lines).toMatchObject([{ level: "error", status: 500, route: EXCLUDED }]);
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

  describe("of a route for probes", () => {
    const probe = (handler: () => Response) =>
      defineRoute({
        route: "/readyz",
        access: "public",
        successLogLevel: "debug",
        failureResponse: () => Response.json({ status: "unavailable" }, { status: 503 }),
        handler,
      });
    const ok = () => Response.json({ status: "ok" });
    const usedAnswer = new Response("marker", { status: 503 });

    it("has a success at level debug, with the usual fields", async () => {
      await probe(ok)(get("/readyz"), withParams());

      expect(lines).toMatchObject([
        { level: "debug", msg: "request", method: "GET", route: "/readyz", status: 200 },
      ]);
    });

    it.each([
      ["info", 302],
      ["info", 404],
      ["error", 503],
    ])("keeps level %s for an answer with status %i", async (level, status) => {
      await probe(() => new Response(null, { status }))(get("/readyz"), withParams());
      expect(lines).toMatchObject([{ level, status }]);
    });

    it("keeps the level and the answer of a refusal", async () => {
      vi.mocked(checkRateLimit).mockRejectedValue(
        new ProblemError("rate_limited", { retryAfterSeconds: 1 }),
      );
      const answer = await probe(ok)(get("/readyz"), withParams());

      expect(answer.headers.get("Content-Type")).toBe("application/problem+json");
      expect(lines).toMatchObject([{ level: "info", status: 429 }]);
    });

    it("answers a failure with its own response, and writes one line with the error", async () => {
      const answer = await probe(() => {
        throw new TypeError("marker");
      })(get("/readyz"), withParams());

      expect(answer.status).toBe(503);
      expect(answer.headers.get("Cache-Control")).toBe("private, no-store");
      expect(await answer.json()).toEqual({ status: "unavailable" });
      expect(lines).toMatchObject([{ level: "error", status: 503, err: { class: "TypeError" } }]);
      expect(JSON.stringify(lines)).not.toContain("marker");
    });

    it.each<[string, () => unknown]>([
      [
        "throws",
        () => {
          throw new RangeError("second marker");
        },
      ],
      ["gives Response.error()", () => Response.error()],
      ["gives a used answer", () => usedAnswer],
      ["gives nothing", () => undefined],
      ["gives a 200", ok],
      ["gives a 204", () => new Response(null, { status: 204 })],
    ])(
      "answers a failed guard with the problem if its own response %s, and logs the first error once",
      async (_, failureResponse) => {
        await usedAnswer.text().catch(() => {});
        vi.mocked(checkRateLimit).mockRejectedValue(new TypeError("marker"));
        const route = defineRoute({
          route: EXCLUDED,
          access: "public",
          failureResponse: failureResponse as () => Response,
          handler: ok,
        });

        const answer = await route(get(EXCLUDED), withParams());

        await expectContractResponse(answer, { method: "GET", path: EXCLUDED, status: 500 });
        expect(answer.headers.get("Cache-Control")).toBe("private, no-store");
        expect(lines).toMatchObject([{ level: "error", status: 500, err: { class: "TypeError" } }]);
        expect(JSON.stringify(lines)).not.toContain("marker");
      },
    );
  });
});

describe("a query that the route checks itself", () => {
  const CALLBACK = "/auth/github/callback";
  const MARKER = "marker-raw-query";
  const handler = vi.fn<(input: { uncheckedQuery: UncheckedQuery }) => Response>();
  const route = defineRoute({ route: CALLBACK, access: "public", rawQuery: true, handler });

  beforeEach(() => {
    handler.mockReset().mockImplementation(() => noContent());
  });

  it("is handed over as it came, also with repeated and unknown parameters", async () => {
    await route(get(`${CALLBACK}?a=1&a=2&b=%20x`), withParams());

    expect(handler.mock.calls[0]?.[0]).toMatchObject({
      query: undefined,
      uncheckedQuery: [
        ["a", "1"],
        ["a", "2"],
        ["b", " x"],
      ],
    });
  });

  it("cannot be changed", async () => {
    await route(get(`${CALLBACK}?a=1`), withParams());

    const query = handler.mock.calls[0]?.[0].uncheckedQuery;
    expect(Object.isFrozen(query)).toBe(true);
    expect(query?.every((pair) => Object.isFrozen(pair))).toBe(true);
  });

  it("is off by default", async () => {
    const usual = vi.fn(() => noContent());

    await defineRoute({ route: "/github/setup", handler: usual })(
      get(`/github/setup?a=${MARKER}`),
      withParams(),
    );

    expect(usual).toHaveBeenCalledOnce();
    expect(JSON.stringify(usual.mock.calls)).not.toContain(MARKER);
    expect(Object.keys((usual.mock.calls as unknown[][])[0]?.[0] as object)).not.toContain(
      "uncheckedQuery",
    );
  });

  it("is not read before the rate limit", async () => {
    vi.mocked(checkRateLimit).mockRejectedValue(
      new ProblemError("rate_limited", { retryAfterSeconds: 3 }),
    );

    const answer = await route(get(`${CALLBACK}?a=1&a=2`), withParams());

    expect(answer.status).toBe(429);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    ["repeated", `state=${MARKER}&state=${MARKER}`],
    ["unknown", `${MARKER}=${MARKER}`],
    ["over-long", `state=${MARKER.repeat(100)}`],
  ])("a marker in a parameter that is %s reaches no log and no answer", async (_case, query) => {
    const works = await route(get(`${CALLBACK}?${query}`), withParams());
    handler.mockImplementation(({ uncheckedQuery }) => {
      throw new Error(JSON.stringify(uncheckedQuery));
    });
    const fails = await route(get(`${CALLBACK}?${query}`), withParams());

    expect([works.status, fails.status]).toEqual([204, 500]);
    const seen = [works, fails].map(async (answer) => [[...answer.headers], await answer.text()]);
    expect(JSON.stringify([lines, await Promise.all(seen)])).not.toContain(MARKER);
    expect(lines).toHaveLength(2);
  });

  it("is refused together with a schema for the query", () => {
    const both = { route: CALLBACK, query: z.strictObject({}), rawQuery: true, handler } as const;

    // @ts-expect-error The types refuse it too.
    expect(() => defineRoute(both)).toThrow("either");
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
