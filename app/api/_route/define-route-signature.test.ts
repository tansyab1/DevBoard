import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ProblemError } from "@/platform/http/problem";
import { noContent } from "@/platform/http/respond";
import { securityHeaders } from "@/platform/http/security-headers";
import { createLogger, logger } from "@/platform/logging";
import { chunkedRequest, jsonRequest } from "@/tests/fixtures/http/requests";
import { REQUEST_ID } from "@/tests/fixtures/http/samples";
import { expectContractResponse } from "@/tests/helpers/contract";
import { APP_URL, stubWebSettings } from "@/tests/integration/support/web";
import { defineRoute } from "./define-route";
import { checkCsrf } from "./guards/csrf";
import { checkOwner } from "./guards/owner";
import { checkRateLimit } from "./guards/rate-limit";

vi.mock("./guards/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("./guards/csrf", () => ({ checkCsrf: vi.fn() }));
vi.mock("./guards/owner", () => ({ checkOwner: vi.fn() }));

const KB = 1_024;
const WEBHOOK = "/api/webhooks/github";

const withParams = () => ({ params: Promise.resolve({}) });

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
  const HOST = { Host: new URL(APP_URL).host };
  const DELIVERY = {
    "X-Hub-Signature-256": "sha256=fake",
    "X-Request-Id": REQUEST_ID,
  };
  const SIGNATURE = { ...HOST, ...DELIVERY };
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

  /** The policy has a nonce, which no other answer has. */
  const expectSecurityHeaders = ({ headers }: Response) => {
    const nonce = /'nonce-([^']+)'/.exec(headers.get("content-security-policy") ?? "")?.[1];
    expect(nonce).toBeTruthy();
    for (const [name, value] of securityHeaders(APP_URL, nonce ?? "")) {
      expect(headers.get(name)).toBe(value);
    }
  };

  beforeEach(() => {
    stubWebSettings();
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
      headers: { ...HOST, "X-Request-Id": REQUEST_ID, ...headers },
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

  it.each([
    ["a foreign host", { Host: "evil.test" }],
    [
      "a foreign host and the own one as forwarded",
      { Host: "evil.test", "X-Forwarded-Host": HOST.Host },
    ],
    ["no host", {}],
  ])("answer 421 to %s before anything else, with every security header", async (_, host) => {
    // Without a secret the answer would be 404, and with a used-up limit 429.
    isConfigured.mockReturnValue(false);
    vi.mocked(checkRateLimit).mockRejectedValue(new Error("must not run"));
    const chunked = chunkedRequest(WEBHOOK, new Uint8Array(KB), {
      headers: { ...DELIVERY, ...host },
    });

    const answer = await webhook(chunked.request, withParams());

    await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 421 });
    expect(await answer.json()).toMatchObject({ code: "wrong_host" });
    expectSecurityHeaders(answer);
    // Otherwise the sender could go on with a body that nobody reads.
    expect(answer.headers.get("Connection")).toBe("close");
    expect(chunked.sent()).toBe(0);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(isConfigured).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    expect(lines).toMatchObject([{ level: "info", status: 421, route: WEBHOOK }]);
  });

  it("have the security headers on every answer, each with its own nonce", async () => {
    const taken = await deliver();
    const malformed = await deliver("{");
    verifySignature.mockRejectedValue(new Error("marker"));
    const failed = await deliver();

    const answers = [taken, malformed, failed];
    expect(answers.map(({ status }) => status)).toEqual([202, 400, 500]);
    answers.forEach(expectSecurityHeaders);
    const policies = answers.map(({ headers }) => headers.get("content-security-policy"));
    expect(new Set(policies).size).toBe(3);
  });

  it("alone do this: proxy.ts has done it for every other route", async () => {
    const route = defineRoute({ route: "/github/setup", handler: () => noContent() });

    const answer = await route(
      jsonRequest("/github/setup", {}, { Host: "evil.test" }),
      withParams(),
    );

    expect(answer.status).toBe(204);
    expect(answer.headers.has("content-security-policy")).toBe(false);
  });

  it("answer 404 without a secret, read nothing and record nothing", async () => {
    isConfigured.mockReturnValue(false);
    const chunked = chunkedRequest(WEBHOOK, new Uint8Array(KB), { headers: HOST });

    const answer = await webhook(chunked.request, withParams());

    await expectContractResponse(answer, { method: "POST", path: WEBHOOK, status: 404 });
    expect(chunked.sent()).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });
});
