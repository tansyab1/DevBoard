import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProblemError } from "@/platform/http/problem";
import { createLogger, logger } from "@/platform/logging";
import { expectContractResponse } from "@/tests/helpers/contract";
import { defineRoute } from "./define-route";
import type { RouteTemplate } from "./guard";
import { checkCsrf } from "./guards/csrf";
import { checkOwner } from "./guards/owner";
import { checkRateLimit } from "./guards/rate-limit";

vi.mock("./guards/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("./guards/csrf", () => ({ checkCsrf: vi.fn() }));
vi.mock("./guards/owner", () => ({ checkOwner: vi.fn() }));

const START = "/auth/github/start";
const IMAGE = { "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" };
const to = (location: string) => () =>
  new Response(null, { status: 303, headers: { Location: location } });
const handler = vi.fn(to("/handled"));
const route = defineRoute({
  route: START,
  navigation: { from: "own-site", refusal: to("/refused") },
  handler,
});
const call = (headers: Record<string, string>) =>
  route(new Request(`http://localhost${START}`, { headers }), { params: Promise.resolve({}) });

let lines: Record<string, unknown>[];

beforeEach(() => {
  lines = [];
  const capture = createLogger((line) => {
    lines.push(JSON.parse(line) as Record<string, unknown>);
  });
  vi.spyOn(logger, "child").mockImplementation((fields) => capture.child(fields));
  for (const guard of [checkRateLimit, checkCsrf, checkOwner]) {
    vi.mocked(guard).mockReset().mockResolvedValue(undefined);
  }
  handler.mockClear();
});

it("a request that opens no page gets the refusal before any guard: not counted, no database", async () => {
  const answer = await call(IMAGE);

  await expectContractResponse(answer, { method: "GET", path: START, status: 303 });
  expect(answer.headers.get("location")).toBe("/refused");
  expect(answer.headers.get("cache-control")).toBe("private, no-store");
  for (const step of [checkRateLimit, checkCsrf, checkOwner, handler]) {
    expect(step).not.toHaveBeenCalled();
  }
  expect(lines).toMatchObject([{ level: "info", route: START, status: 303 }]);
});

it("a navigation from another site is refused if the route wants its own", async () => {
  const cross = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "cross-site" };
  expect((await call(cross)).headers.get("location")).toBe("/refused");
  expect(checkRateLimit).not.toHaveBeenCalled();
});

it("a page that the user opens passes every guard and reaches the handler", async () => {
  const page = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
  for (const headers of [{ ...page, "Sec-Fetch-Site": "same-origin" }, {}]) {
    expect((await call(headers)).headers.get("location")).toBe("/handled");
  }
  expect(checkRateLimit).toHaveBeenCalledTimes(2);
  expect(checkOwner).toHaveBeenCalledTimes(2);
});

it("a route without the setting answers every kind of request", async () => {
  const usual = defineRoute({ route: "/github/setup", handler });
  const request = new Request("http://localhost/github/setup", { headers: IMAGE });

  const answer = await usual(request, { params: Promise.resolve({}) });

  expect(answer.headers.get("location")).toBe("/handled");
  expect(checkRateLimit).toHaveBeenCalledOnce();
});

describe("requests that a page of another site makes without opening a page", () => {
  const foreign = (mode: string, destination: string) => ({
    "Sec-Fetch-Site": "cross-site",
    "Sec-Fetch-Mode": mode,
    "Sec-Fetch-Dest": destination,
  });
  const FOREIGN = [
    ["an image", foreign("no-cors", "image")],
    ["a script", foreign("no-cors", "script")],
    ["fetch", foreign("cors", "empty")],
    ["a frame", foreign("navigate", "iframe")],
  ] as const;
  const EVENTS = "/api/v1/usage-events";
  const APPS = "/api/v1/apps";
  const callRoute = (path: RouteTemplate, method: string, headers: Record<string, string>) =>
    defineRoute({ route: path, handler })(
      new Request(`http://localhost${path}`, { method, headers }),
      { params: Promise.resolve({}) },
    );

  it.each(FOREIGN)(
    "%s reads nothing, is not counted and costs no query",
    async (_name, headers) => {
      const answer = await callRoute(APPS, "GET", headers);

      await expectContractResponse(answer, { method: "GET", path: APPS, status: 401 });
      for (const step of [checkRateLimit, checkOwner, handler]) expect(step).not.toHaveBeenCalled();
      expect(lines).toMatchObject([{ level: "info", route: APPS, status: 401 }]);
    },
  );

  it.each(FOREIGN)("%s changes nothing and is not counted", async (_name, headers) => {
    vi.mocked(checkCsrf).mockRejectedValue(new ProblemError("csrf_rejected"));
    const answer = await callRoute(EVENTS, "POST", headers);

    await expectContractResponse(answer, { method: "POST", path: EVENTS, status: 403 });
    expect(checkCsrf).toHaveBeenCalledOnce();
    for (const step of [checkRateLimit, checkOwner, handler]) expect(step).not.toHaveBeenCalled();
  });

  it("a change is refused even if the CSRF check lets it pass", async () => {
    expect((await callRoute(EVENTS, "POST", foreign("cors", "empty"))).status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string>]>([
    ["our own page", { ...foreign("cors", "empty"), "Sec-Fetch-Site": "same-origin" }],
    ["a browser without the headers", {}],
    ["a link on another site", foreign("navigate", "document")],
  ])("%s is counted and checked as before", async (_name, headers) => {
    await callRoute(APPS, "GET", headers);
    for (const step of [checkRateLimit, checkOwner, handler]) {
      expect(step).toHaveBeenCalledOnce();
    }
  });

  it.each(["/healthz", "/api/v1/instance/deletion/{deletionId}"] as const)(
    "the public route %s stays as it is, because its contract has no refusal",
    async (path) => {
      const open = defineRoute({ route: path, access: "public", handler });
      const request = new Request("http://localhost/", { headers: foreign("no-cors", "image") });
      await open(request, { params: Promise.resolve({}) });
      expect(checkRateLimit).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledOnce();
    },
  );
});
