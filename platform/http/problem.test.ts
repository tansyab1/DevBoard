import { describe, expect, it } from "vitest";
import { expectContractResponse } from "@/tests/helpers/contract";
import { problemSamples, REQUEST_ID } from "@/tests/fixtures/http/samples";
import { ProblemError, problemResponse, type ProblemCode } from "./problem";

const errorFor = (code: ProblemCode) =>
  code === "rate_limited"
    ? new ProblemError(code, { retryAfterSeconds: 7 })
    : new ProblemError(code);

const samples = Object.entries(problemSamples) as [
  ProblemCode,
  (typeof problemSamples)[ProblemCode],
][];

describe("problemResponse", () => {
  it.each(samples)("answers %s as the contract declares it", async (code, expected) => {
    const answer = problemResponse(errorFor(code), REQUEST_ID);

    await expectContractResponse(answer, expected);
    expect(await answer.json()).toEqual({
      type: `/problems/${code}`,
      title: expect.stringMatching(/^[A-Z][^.]+$/) as string,
      status: expected.status,
      code,
      requestId: REQUEST_ID,
    });
  });

  it("errors are application/problem+json without internals", async () => {
    const cause = new Error("select * from marker_table where login = 'octo-owner'");

    const answer = problemResponse(new ProblemError("internal_error", { cause }), REQUEST_ID);

    expect(answer.headers.get("content-type")).toBe("application/problem+json");
    expect(await answer.text()).not.toMatch(/marker|octo|select|stack|cause/i);
  });

  it.each([
    [7, "7"],
    [0.2, "1"],
    [0, "1"],
    [1.1, "2"],
  ])("sends a wait of %d seconds as Retry-After %s", (retryAfterSeconds, header) => {
    const answer = problemResponse(
      new ProblemError("rate_limited", { retryAfterSeconds }),
      REQUEST_ID,
    );

    expect(answer.headers.get("retry-after")).toBe(header);
  });

  it("ends the connection after a body that is too large, and after no other problem", () => {
    const closing = samples
      .map(([code]) => code)
      .filter((code) => problemResponse(errorFor(code), REQUEST_ID).headers.has("connection"));

    expect(closing).toEqual(["payload_too_large"]);
  });

  it("ends the connection when the thrower asks for it", () => {
    const problem = new ProblemError("malformed_json", { closesConnection: true });

    expect(problemResponse(problem, REQUEST_ID).headers.get("connection")).toBe("close");
  });

  it("lists the wrong fields of a failed validation", async () => {
    const errors = [{ field: "/scope", code: "invalid_value" }];

    const answer = problemResponse(new ProblemError("validation_failed", { errors }), REQUEST_ID);

    expect(await answer.clone().json()).toMatchObject({ errors });
    await expectContractResponse(answer, problemSamples.validation_failed);
  });
});
