import { describe, expect, it } from "vitest";
import { deletionResult, excludedRepositories, SERVER_TIME } from "@/tests/fixtures/http/samples";
import { expectContractResponse } from "@/tests/helpers/contract";
import { noContent, success } from "./respond";

describe("success", () => {
  it("has data and meta.serverTime", async () => {
    const answer = success(deletionResult, { serverTime: SERVER_TIME });

    expect(await answer.clone().json()).toEqual({
      data: { status: "completed" },
      meta: { serverTime: "2026-03-01T10:00:00.000Z" },
    });
    await expectContractResponse(answer, {
      method: "GET",
      path: "/api/v1/instance/deletion/{deletionId}",
      status: 200,
    });
  });

  it("has the cursor and the total of a page", async () => {
    const answer = success(excludedRepositories, {
      serverTime: SERVER_TIME,
      nextCursor: null,
      total: 2,
    });

    await expectContractResponse(answer, {
      method: "GET",
      path: "/api/v1/excluded-repositories",
      status: 200,
    });
  });

  it("can have another status and headers", () => {
    const answer = success(
      {},
      { serverTime: SERVER_TIME },
      { status: 202, headers: { Location: "/api/v1/sync-runs/run-1" } },
    );

    expect(answer.status).toBe(202);
    expect(answer.headers.get("location")).toBe("/api/v1/sync-runs/run-1");
    expect(answer.headers.get("content-type")).toBe("application/json");
  });

  it("fails for a time that does not exist", () => {
    expect(() => success({}, { serverTime: new Date(Number.NaN) })).toThrow(RangeError);
  });
});

describe("noContent", () => {
  it("has status 204, the given headers and no body", async () => {
    const answer = noContent({ "Clear-Site-Data": '"cache"' });

    await expectContractResponse(answer, {
      method: "DELETE",
      path: "/api/v1/session",
      status: 204,
    });
    expect(answer.headers.get("clear-site-data")).toBe('"cache"');
  });
});
