import { beforeEach, expect, test, vi } from "vitest";
import { createGateway, type GatewayOptions } from "@/platform/github/gateway";
import { OutboundError, type OutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { connectGithub } from "./github";

/* The real parts, the database and the fake GitHub are in tests/integration/gateway.test.ts. */

vi.mock("@/platform/github/gateway", () => ({ createGateway: vi.fn() }));

const URL = "https://api.github.example/";
const outbound = vi.fn<OutboundFetch>();
const githubRequestEnded = vi.fn<(status: number | null) => void>();
const wait = vi.fn<(ms: number, signal: AbortSignal) => Promise<void>>();
let lines: string[];

beforeEach(() => {
  lines = [];
  for (const mock of [outbound, githubRequestEnded, wait]) mock.mockReset();
});

function connect() {
  const options = {
    config: { githubApiUrl: URL },
    database: { select: () => ({ from: () => Promise.reject(new Error("the database is out")) }) },
    jobs: { send: vi.fn() },
    clock: { now: () => 0, wait },
    log: createLogger((line) => lines.push(line)),
    fetch: outbound,
    metrics: { githubRequestEnded },
  };
  const { stop } = connectGithub(options as unknown as Parameters<typeof connectGithub>[0]);
  return { stop, gateway: vi.mocked(createGateway).mock.lastCall?.[0] as GatewayOptions };
}

test("each request is counted once with its status", async () => {
  outbound.mockResolvedValue(new Response(null, { status: 304 }));
  await connect().gateway.fetch(URL);
  expect(githubRequestEnded.mock.calls).toEqual([[304]]);
});

test.each([
  ["timeout", [[null]]],
  ["network", [[null]]],
  ["not_allowed", []],
  ["invalid_request", []],
] as const)("a request without an answer is counted only if it left (%s)", async (code, calls) => {
  const error = new OutboundError(code, "api.github.example");
  outbound.mockRejectedValue(error);
  await expect(connect().gateway.fetch(URL)).rejects.toBe(error);
  expect(githubRequestEnded.mock.calls).toEqual(calls);
});

test("the stop ends every wait, with and without a signal of the caller", () => {
  const { stop, gateway } = connect();
  const caller = new AbortController();
  void gateway.clock.wait(1);
  void gateway.clock.wait(2, caller.signal);
  void gateway.clock.wait(3, new AbortController().signal);
  const isEnded = () => wait.mock.calls.map(([, signal]) => signal.aborted);
  caller.abort();
  expect(isEnded()).toEqual([false, true, false]);
  void stop();
  expect(isEnded()).toEqual([true, true, true]);
});

test("a tick that cannot be queued is logged, and the schedule brings the next one", async () => {
  connect().gateway.onResume();
  await vi.waitFor(() => expect(lines.join()).toContain("The tick after a pause is not queued"));
});
