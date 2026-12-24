import { beforeEach, expect, it, vi } from "vitest";
import { createOutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { identify } from "./github-oauth";

vi.mock("@/platform/http/outbound", { spy: true });

const outbound = vi.fn<typeof fetch>();
const answer = { code: "some-code", state: "s".repeat(43), verifier: "v".repeat(43) };
const identifyIn = (environment: "production" | "test", githubWebUrl: string) =>
  identify(
    {
      environment,
      appUrl: "https://devboard.example",
      githubWebUrl,
      githubApiUrl: "https://api.github.com",
      githubClientId: "fake",
      githubClientSecret: "fake",
    },
    answer,
    createLogger(() => {}),
  );

beforeEach(() => {
  outbound.mockReset().mockImplementation(() => Promise.resolve(Response.json({ error: "x" })));
  vi.mocked(createOutboundFetch).mockReturnValue(outbound);
});

// `platform/config` and the wrapper for outbound requests refuse such an address too.
it("production sends the code and the secret to no address without TLS", async () => {
  expect(await identifyIn("production", "http://github.test")).toEqual({ refusal: "github_error" });
  expect(outbound).not.toHaveBeenCalled();
});

it.each([
  ["production", "https://github.com"],
  ["test", "http://github.test"],
] as const)("%s asks %s", async (environment, address) => {
  await identifyIn(environment, address);
  expect(outbound).toHaveBeenCalledOnce();
  expect(outbound.mock.calls[0]?.[0]).toBe(`${address}/login/oauth/access_token`);
});
