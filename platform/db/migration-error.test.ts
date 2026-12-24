import { expect, test } from "vitest";
import { describeError } from "./migration-error";

const MARKER = "marker-value";
const withCode = (code: unknown) => Object.assign(new Error(MARKER), { code });

test.each([
  ["an answer of PostgreSQL", withCode("23505"), "SQLSTATE 23505"],
  ["an error that wraps one", new Error(MARKER, { cause: withCode("23505") }), "SQLSTATE 23505"],
  ["an error of Node", withCode("ECONNREFUSED"), "ECONNREFUSED"],
  ["an error without a code", new TypeError(MARKER), "TypeError"],
  ["a code that is no text", withCode(7), "Error"],
  ["something that is no error", MARKER, "unknown error"],
])("describes %s without its message", (_name, error, description) => {
  expect(describeError(error)).toBe(description);
});
