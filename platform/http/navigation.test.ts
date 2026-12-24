import { describe, expect, it } from "vitest";
import { isForeignSubrequest, isPageNavigation } from "./navigation";

const PAGE = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
const passes = (from: "own-site" | "anywhere", headers: Record<string, string>) =>
  isPageNavigation(new Headers(headers), from);

describe("a page that the user opens", () => {
  it.each([
    ["from our own page", "same-origin"],
    ["from the address bar or a bookmark", "none"],
  ])("passes %s", (_case, site) => {
    const headers = { ...PAGE, "Sec-Fetch-Site": site, "Sec-Fetch-User": "?1" };
    expect(passes("own-site", headers)).toBe(true);
    expect(passes("anywhere", headers)).toBe(true);
  });

  it.each(["cross-site", "same-site", "unknown", "", "same-origin, same-origin"])(
    "passes from elsewhere (%j) only where other sites may send the browser",
    (site) => {
      const headers = { ...PAGE, "Sec-Fetch-Site": site };
      expect(passes("own-site", headers)).toBe(false);
      expect(passes("anywhere", headers)).toBe(true);
    },
  );

  it.each([
    ["none of the headers", {}],
    ["only the mode", { "Sec-Fetch-Mode": "navigate" }],
    ["only the site", { "Sec-Fetch-Site": "same-origin" }],
    ["another purpose", { ...PAGE, "Sec-Purpose": "something-new" }],
  ])("passes in a browser that sends %s", (_case, headers) => {
    expect(passes("own-site", headers)).toBe(true);
  });
});

describe("everything else is refused, from our own pages too", () => {
  it.each<[string, Record<string, string>]>([
    ["an image", { "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" }],
    ["a script", { "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "script" }],
    ["fetch", { "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty" }],
    ["fetch without CORS", { "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "empty" }],
    ["fetch of the same origin", { "Sec-Fetch-Mode": "same-origin", "Sec-Fetch-Dest": "empty" }],
    ["a web socket", { "Sec-Fetch-Mode": "websocket", "Sec-Fetch-Dest": "empty" }],
    ["only a mode that is no navigation", { "Sec-Fetch-Mode": "no-cors" }],
    ["the mode twice", { "Sec-Fetch-Mode": "navigate, navigate" }],
    ["an iframe", { ...PAGE, "Sec-Fetch-Dest": "iframe" }],
    ["a frame", { ...PAGE, "Sec-Fetch-Dest": "frame" }],
    ["an embed", { ...PAGE, "Sec-Fetch-Dest": "embed" }],
    ["an object", { ...PAGE, "Sec-Fetch-Dest": "object" }],
    ["a fenced frame", { ...PAGE, "Sec-Fetch-Dest": "fencedframe" }],
    ["a prefetch by speculation rules", { ...PAGE, "Sec-Purpose": "prefetch" }],
    ["a prerender", { ...PAGE, "Sec-Purpose": "prefetch;prerender" }],
    ["a prefetch of an older Chrome or Safari", { Purpose: "prefetch" }],
    ["a prefetch of an older Firefox", { "X-Moz": "prefetch" }],
  ])("%s", (_case, headers) => {
    const own = { "Sec-Fetch-Site": "same-origin", ...headers };
    expect(passes("own-site", own)).toBe(false);
    expect(passes("anywhere", own)).toBe(false);
  });
});

describe("a request of a page of another site that opens no page", () => {
  const foreign = (headers: Record<string, string>) =>
    isForeignSubrequest(new Headers({ "Sec-Fetch-Site": "cross-site", ...headers }));

  it.each([
    ["an image", { "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" }],
    ["a frame", { ...PAGE, "Sec-Fetch-Dest": "iframe" }],
    ["a prefetch", { ...PAGE, "Sec-Purpose": "prefetch" }],
  ])("is %s", (_case, headers) => {
    expect(foreign(headers)).toBe(true);
    for (const site of ["same-origin", "same-site", "none"]) {
      expect(foreign({ ...headers, "Sec-Fetch-Site": site }), site).toBe(false);
    }
  });

  it("is not a link, and not a request without the headers", () => {
    expect(foreign(PAGE)).toBe(false);
    expect(isForeignSubrequest(new Headers())).toBe(false);
    expect(isForeignSubrequest(new Headers({ "Sec-Fetch-Mode": "no-cors" }))).toBe(false);
  });
});
