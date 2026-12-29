import { describe, expect, test } from "vitest";
import { readLimitNumbers, readNextPage, readRequestId } from "./schemas";

const NOW = 1_798_545_600_000;
const NUMBERS = {
  "x-ratelimit-resource": "core",
  "x-ratelimit-limit": "5000",
  "x-ratelimit-used": "12",
  "x-ratelimit-remaining": "4988",
  "x-ratelimit-reset": "1798549200",
};

describe("the numbers of the limit", () => {
  test("they are read for the limit that was asked about", () => {
    const expected = { limit: 5_000, used: 12, remaining: 4_988, resetAt: 1_798_549_200_000 };
    expect(readLimitNumbers(new Headers(NUMBERS), "rest", NOW)).toEqual(expected);
    expect(readLimitNumbers(new Headers(NUMBERS), "graphql", NOW)).toBeNull();
    const other = new Headers({ ...NUMBERS, "x-ratelimit-resource": "graphql" });
    expect(readLimitNumbers(other, "graphql", NOW)).toEqual(expected);
  });

  test.each([
    { "x-ratelimit-resource": "search" },
    { "x-ratelimit-limit": "x" },
    { "x-ratelimit-used": "-1" },
    { "x-ratelimit-remaining": "" },
    { "x-ratelimit-reset": "1e9" },
  ])("numbers of another limit, or that are none, are left out (%o)", (wrong) => {
    expect(readLimitNumbers(new Headers({ ...NUMBERS, ...wrong }), "rest", NOW)).toBeNull();
  });
});

test("a reset is never later than a day from now", () => {
  const headers = new Headers({ ...NUMBERS, "x-ratelimit-reset": "999999999999" });
  expect(readLimitNumbers(headers, "rest", 0)?.resetAt).toBe(86_400_000);
});

describe("the next page", () => {
  const next = "https://api.github.com/repositories/1/issues?per_page=1&page=2&after=x";

  test("its parameters come from the link header", () => {
    const link = `<https://api.github.com/x?page=1>; rel="prev", <${next}>; rel="next", <https://api.github.com/x?page=9>; rel="last"`;
    expect(readNextPage(new Headers({ link }))).toEqual({ page: "2", after: "x" });
  });

  test.each(["", `<${next}>; rel="last"`])("the last page has none (%s)", (link) => {
    expect(readNextPage(new Headers({ link }))).toBeNull();
  });
});

test("the ID of a request has a fixed form", () => {
  const read = (id: string) => readRequestId(new Headers({ "x-github-request-id": id }));
  expect(read("C0FF:3A11:1B2:4D5:68F1")).toBe("C0FF:3A11:1B2:4D5:68F1");
  expect(read("a text of somebody")).toBeUndefined();
  expect(read("A".repeat(101))).toBeUndefined();
  expect(readRequestId(new Headers())).toBeUndefined();
});
