import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  deletionResult,
  excludedRepositories,
  REQUEST_ID,
  SERVER_TIME,
  usageEvent,
} from "@/tests/fixtures/http/samples";
import { ApiError, callApi, NoAnswerError } from "./client";
import { ProblemError, problemResponse } from "./problem";
import { noContent, success } from "./respond";

const EXCLUDED = "/api/v1/excluded-repositories";
const DELETION = "/api/v1/instance/deletion/{deletionId}";
const page = { serverTime: SERVER_TIME, nextCursor: null, total: 2 };
const send = vi.fn<typeof fetch>();

beforeEach(() => {
  send.mockReset();
  vi.stubGlobal("fetch", send);
});
afterEach(() => vi.useRealTimers());

const sentRequest = () => {
  const [url, init] = send.mock.calls[0] ?? [];
  return { url, init };
};

describe("callApi", () => {
  it("returns data and meta with the types of the contract", async () => {
    send.mockResolvedValue(success(excludedRepositories, page));

    const answer = await callApi("get", EXCLUDED, { query: { limit: 2 } });

    expect(answer).toEqual({
      data: excludedRepositories,
      meta: { serverTime: "2026-03-01T10:00:00.000Z", nextCursor: null, total: 2 },
    });
    expectTypeOf(answer.data).toEqualTypeOf<{ githubRepoId: string }[]>();
    expect(sentRequest()).toMatchObject({
      url: `${EXCLUDED}?limit=2`,
      init: { method: "GET", cache: "no-store", credentials: "same-origin", redirect: "error" },
    });
  });

  it("lets a request outlive the page if the caller asks for it", async () => {
    send.mockImplementation(() => Promise.resolve(success(excludedRepositories, page)));

    await callApi("get", EXCLUDED, { keepalive: true });
    await callApi("get", EXCLUDED);

    expect(send.mock.calls.map(([, init]) => init?.keepalive)).toEqual([true, false]);
  });

  it("leaves out query values that are undefined", async () => {
    send.mockResolvedValue(success(excludedRepositories, page));

    await callApi("get", EXCLUDED, { query: { limit: undefined, cursor: "a&b=c" } });

    expect(sentRequest().url).toBe(`${EXCLUDED}?cursor=a%26b%3Dc`);
  });

  it("sends a body as JSON and returns nothing for 204", async () => {
    send.mockResolvedValue(noContent());

    const answer = await callApi("post", "/api/v1/usage-events", { body: usageEvent });

    expect(answer).toBeUndefined();
    expect(sentRequest().init).toMatchObject({
      method: "POST",
      body: JSON.stringify(usageEvent),
      headers: { "Content-Type": "application/json" },
    });
  });

  it("puts parameters into the path as text", async () => {
    send.mockResolvedValue(success(deletionResult, { serverTime: SERVER_TIME }));

    await callApi("get", DELETION, { path: { deletionId: "a/b?c#d" } });

    expect(sentRequest().url).toBe("/api/v1/instance/deletion/a%2Fb%3Fc%23d");
  });

  it.each(["", ".", ".."])(
    "refuses '%s' as a parameter, which would be another path",
    async (id) => {
      await expect(callApi("get", DELETION, { path: { deletionId: id } })).rejects.toThrow(
        TypeError,
      );
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("refuses a missing parameter that got past the types", async () => {
    const input = { path: {} } as { path: { deletionId: string } };

    await expect(callApi("get", DELETION, input)).rejects.toThrow("deletionId");
    expect(send).not.toHaveBeenCalled();
  });

  it("only accepts operations, parameters and bodies of the contract", () => {
    const wrongCalls = () => [
      // @ts-expect-error The path has no such method.
      callApi("post", EXCLUDED),
      // @ts-expect-error The parameter is missing.
      callApi("get", DELETION),
      // @ts-expect-error The query has no such field.
      callApi("get", EXCLUDED, { query: { page: 2 } }),
      // @ts-expect-error The body is missing.
      callApi("post", "/api/v1/usage-events"),
    ];
    expect(wrongCalls).toBeTypeOf("function");
  });

  it("throws the problem of the server as an ApiError", async () => {
    const errors = [{ field: "limit", code: "too_big" }];
    send.mockResolvedValue(
      problemResponse(new ProblemError("validation_failed", { errors }), REQUEST_ID),
    );

    const error = await callApi("get", EXCLUDED).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: "validation_failed",
      status: 422,
      requestId: REQUEST_ID,
      errors,
      retryAfterSeconds: undefined,
    });
  });

  it("tells how long to wait after 429", async () => {
    send.mockResolvedValue(
      problemResponse(new ProblemError("rate_limited", { retryAfterSeconds: 7 }), REQUEST_ID),
    );

    await expect(callApi("get", EXCLUDED)).rejects.toMatchObject({
      code: "rate_limited",
      retryAfterSeconds: 7,
    });
  });

  it.each(["soon", "-1", "1.5", "", "9".repeat(400), "Wed, 21 Oct 2026 07:28:00 GMT"])(
    "leaves out the wait '%s', which is no number of seconds",
    async (wait) => {
      const answer = problemResponse(
        new ProblemError("rate_limited", { retryAfterSeconds: 7 }),
        REQUEST_ID,
      );
      answer.headers.set("Retry-After", wait);
      send.mockResolvedValue(answer);

      await expect(callApi("get", EXCLUDED)).rejects.toMatchObject({
        code: "rate_limited",
        retryAfterSeconds: undefined,
      });
    },
  );
});

describe("a problem with a wrong shape", () => {
  it.each([
    ["errors is a text", { errors: "boom" }],
    ["errors is null", { errors: null }],
    ["an error is no object", { errors: ["boom"] }],
    ["an error has no code", { errors: [{ field: "a" }] }],
    ["an error has a number as field", { errors: [{ field: 1, code: "x" }] }],
    ["the reference is no UUID", { requestId: "<b>call 0800</b>" }],
    ["the reference is missing", { requestId: undefined }],
    ["the status is another one", { status: 500 }],
    ["the code is unknown", { code: "new_code" }],
    ["the code is inherited", { code: "toString" }],
  ])("is no answer of the API: %s", async (_, change) => {
    const problem = { status: 422, code: "validation_failed", requestId: REQUEST_ID, ...change };
    send.mockResolvedValue(Response.json(problem, { status: 422 }));

    await expect(callApi("get", EXCLUDED)).rejects.toBeInstanceOf(NoAnswerError);
  });
});

describe("without a usable answer", () => {
  const isNoAnswer = async () => {
    const error = await callApi("get", EXCLUDED).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(NoAnswerError);
  };

  it("a lost connection is a NoAnswerError", async () => {
    send.mockRejectedValue(new TypeError("Failed to fetch"));
    await isNoAnswer();
  });

  it.each([
    ["an error page of a proxy", new Response("<h1>Bad Gateway</h1>", { status: 502 })],
    ["a page with status 200", new Response("<html>")],
    ["JSON without data", Response.json({ meta: { serverTime: "x" } })],
    ["JSON without a server time", Response.json({ data: [], meta: {} })],
    [
      "JSON with a server time that is no time",
      Response.json({ data: [], meta: { serverTime: "soon" } }),
    ],
    ["JSON that is no object", Response.json(null)],
    ["an unknown problem", Response.json({ code: "new_code", requestId: "x" }, { status: 400 })],
    ["a problem without a reference", Response.json({ code: "not_found" }, { status: 404 })],
  ])("so is %s", async (_, answer) => {
    send.mockResolvedValue(answer);
    await isNoAnswer();
  });

  /** Never answers, and fails like fetch when the signal ends. */
  const hang = () =>
    send.mockImplementation(
      (_, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason as Error));
        }),
    );

  it("so is no answer in the given time", async () => {
    hang();
    const limit = vi.spyOn(AbortSignal, "timeout");

    await expect(callApi("get", EXCLUDED, { timeoutMs: 1 })).rejects.toBeInstanceOf(NoAnswerError);

    // The usual limit would end this call too, only later.
    expect(limit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("a call that the caller stops ends with the reason of the caller", async () => {
    hang();
    const controller = new AbortController();
    const call = callApi("get", EXCLUDED, { signal: controller.signal });

    controller.abort();

    await expect(call).rejects.toMatchObject({ name: "AbortError" });
  });
});
