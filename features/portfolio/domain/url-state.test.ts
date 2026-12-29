import { describe, expect, it, test } from "vitest";
import { DEFAULT_URL_STATE, parseUrlState, QUERY_MAX_LENGTH, writeUrlState } from "./url-state";

describe("reading the address", () => {
  it("reads the three values", () => {
    expect(parseUrlState("?sort=name&status=building&q=cli")).toEqual({
      sort: "name",
      status: "building",
      query: "cli",
    });
    expect(parseUrlState("")).toEqual(DEFAULT_URL_STATE);
    expect(DEFAULT_URL_STATE).toEqual({ sort: "attention", status: "all", query: "" });
  });

  test.each([
    ["unknown values", "?sort=foo&status=bar"],
    ["names that every object has", "?sort=constructor&status=toString"],
    ["another case", "?sort=Name&status=BUILDING"],
    ["empty values", "?sort=&status=&q="],
    ["doubled values", "?sort=name&sort=name&status=idea&status=building&q=a&q=b"],
    ["names as a list", "?sort[]=name&status[]=idea&q[]=a"],
    ["a very long text", `?q=${"x".repeat(QUERY_MAX_LENGTH + 1)}`],
    ["very long values", `?sort=${"name".repeat(5_000)}&status=${"idea".repeat(5_000)}`],
    ["broken characters", "?sort=%E0%A4%A&status=%&q=%E0%A4%A"],
    ["control characters", "?q=a%00b"],
    ["a line break", "?q=a%0Ab"],
  ])("unknown values give defaults: %s", (_name, address) => {
    expect(parseUrlState(address)).toEqual(DEFAULT_URL_STATE);
  });

  it("one broken value does not touch the others", () => {
    expect(parseUrlState("?sort=foo&status=idea&q=cli")).toEqual({
      sort: "attention",
      status: "idea",
      query: "cli",
    });
  });
});

describe("writing the address", () => {
  it("leaves out what is the default", () => {
    expect(writeUrlState("?sort=name&q=x", DEFAULT_URL_STATE)).toBe("");
    expect(writeUrlState("", { sort: "name", status: "building", query: "" })).toBe(
      "?sort=name&status=building",
    );
  });

  it("keeps what belongs to others, such as the filter of T-074", () => {
    const state = { sort: "name", status: "all", query: "cli" } as const;
    expect(writeUrlState("?attention=true&q=old&q=older&x=1", state)).toBe(
      "?attention=true&x=1&sort=name&q=cli",
    );
  });

  test.each(["ứng dụng", "a&b=c#d?e", "50% + c++", 'say "hi"', "  two  spaces ", "日本語 🎉"])(
    "gives the same text back: %s",
    (query) => {
      const state = { sort: "release", status: "archived", query } as const;
      expect(parseUrlState(writeUrlState("", state))).toEqual(state);
    },
  );
});
