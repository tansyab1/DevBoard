import { beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/platform/logging";
import { noContent } from "@/platform/http/respond";
import { expectContractResponse } from "@/tests/helpers/contract";
import { defineRoute } from "../define-route";

// The guard for rate limits is real and reads the number of trusted proxies.
vi.mock("@/platform/config", () => ({ getConfig: () => ({ trustedProxyHops: 0 }) }));

/** What a route does while its guards are not finished. T-028 replaces the guards and this file. */

const CONNECTION = "/api/v1/github-connection";
const CHECKS = "/api/v1/github-connection/checks";
const context = { params: Promise.resolve({}) };
const handler = vi.fn(() => noContent());
const sameOrigin = { "Sec-Fetch-Site": "same-origin" };

beforeEach(() => {
  handler.mockClear();
  const silent = { info: () => {}, error: () => {} };
  vi.spyOn(logger, "child").mockReturnValue(silent as unknown as typeof logger);
});

describe("the guards for owner and CSRF refuse until they are replaced", () => {
  it("a read answers 401", async () => {
    const route = defineRoute({ route: CONNECTION, handler });

    const answer = await route(new Request("http://localhost/"), context);

    await expectContractResponse(answer, { method: "GET", path: CONNECTION, status: 401 });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(["owner", "public"] as const)(
    "a change on a route for access %s answers 403, also from the same origin",
    async (access) => {
      const route = defineRoute({ route: CHECKS, access, handler });
      const request = new Request("http://localhost/", { method: "POST", headers: sameOrigin });

      const answer = await route(request, context);

      await expectContractResponse(answer, { method: "POST", path: CHECKS, status: 403 });
      expect(handler).not.toHaveBeenCalled();
    },
  );
});
