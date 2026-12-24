import { describe, expect, test } from "vitest";
import { requestIdFrom } from "./request-id";

const UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const GIVEN = "0198f2a4-7c1e-7d5a-9b3c-2f6e8a1d4c70";

describe("requestIdFrom", () => {
  test("accepts a UUID of any version, in lower case", () => {
    expect(requestIdFrom(GIVEN)).toBe(GIVEN);
    expect(requestIdFrom(GIVEN.toUpperCase())).toBe(GIVEN);
  });

  test.each([
    null,
    undefined,
    "",
    "marker",
    `${GIVEN}\n`,
    `${GIVEN}\n{"level":"fatal"}`,
    ` ${GIVEN}`,
    `${GIVEN}, ${GIVEN}`,
    `${GIVEN}marker`,
    GIVEN.replaceAll("-", ""),
    "ghs_f4kef4ke",
    "a".repeat(1_000_000),
  ])("replaces %j", (value) => {
    const id = requestIdFrom(value);
    expect(id).toMatch(UUID);
    expect(requestIdFrom(value)).not.toBe(id);
  });
});
