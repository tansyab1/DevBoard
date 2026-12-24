import { describe, expect, it } from "vitest";
import { csrfRefusalOf } from "./csrf";

const APP = "https://devboard.example";
const refusalOf = (headers: Record<string, string>, appUrl = APP) =>
  csrfRefusalOf(new Headers(headers), appUrl);

describe("Sec-Fetch-Site decides when it is there", () => {
  it("same-origin passes, also without a cookie and with another Origin", () => {
    expect(refusalOf({ "Sec-Fetch-Site": "same-origin" })).toBeUndefined();
    expect(
      refusalOf({ "Sec-Fetch-Site": "same-origin", Origin: "https://other.example" }),
    ).toBeUndefined();
  });

  it.each([
    "cross-site",
    "same-site",
    "none",
    "Same-Origin",
    "SAME-ORIGIN",
    "",
    "same-origin, same-origin",
    "same-origin, cross-site",
    "same-origin;x",
    "unknown",
  ])("%j is refused, also with the right Origin", (site) => {
    expect(refusalOf({ "Sec-Fetch-Site": site, Origin: APP })).toBe("cross_site");
  });

  it("the header twice is refused", () => {
    const headers = new Headers({ Origin: APP });
    headers.append("Sec-Fetch-Site", "same-origin");
    headers.append("Sec-Fetch-Site", "same-origin");

    expect(csrfRefusalOf(headers, APP)).toBe("cross_site");
  });
});

describe("Origin decides when Sec-Fetch-Site is missing", () => {
  it.each([APP, "http://localhost:3000"])("the origin of APP_URL passes: %s", (origin) => {
    expect(refusalOf({ Origin: origin }, origin)).toBeUndefined();
  });

  it.each([
    ["another host", "https://other.example"],
    ["a subdomain", "https://a.devboard.example"],
    ["a host that starts the same", "https://devboard.example.other.example"],
    ["another scheme", "http://devboard.example"],
    ["another port", "https://devboard.example:8443"],
    ["the default port written out", "https://devboard.example:443"],
    ["a path", "https://devboard.example/"],
    ["upper case, which no browser sends", "HTTPS://DEVBOARD.EXAMPLE"],
    ["an opaque origin", "null"],
    ["no value", ""],
    ["several values", `${APP}, ${APP}`],
    ["several values with a space", `${APP} https://other.example`],
  ])("%s is refused", (_case, origin) => {
    expect(refusalOf({ Origin: origin })).toBe("cross_site");
  });
});

it("without both headers the request is refused, and Referer does not help", () => {
  expect(refusalOf({})).toBe("missing_headers");
  expect(refusalOf({ Referer: `${APP}/settings`, Cookie: "a=b" })).toBe("missing_headers");
});
