import { beforeEach, expect, it, vi } from "vitest";
import { createLogger, logger } from "@/platform/logging";
import { expectContractResponse } from "@/tests/helpers/contract";
import { defineRoute } from "./define-route";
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
