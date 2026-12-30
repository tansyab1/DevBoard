import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { isSidebarOpen, sidebarCookieName, storeSidebarState } from "./sidebar-state";

describe("reading", () => {
  test("only the exact word closes the sidebar", () => {
    expect(isSidebarOpen("closed")).toBe(false);
  });

  test.each([
    undefined,
    "",
    "open",
    "Closed",
    " closed",
    "closed;",
    "0",
    "<script>",
    "a".repeat(5000),
  ])("%j counts as the default, which is open", (value) => {
    expect(isSidebarOpen(value)).toBe(true);
  });
});

describe("storing", () => {
  let stored: string[];

  beforeEach(() => {
    stored = [];
    vi.stubGlobal("document", {
      set cookie(text: string) {
        stored.push(text);
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  test("over https the cookie has the prefix and the flags of ADR-0003", () => {
    vi.stubGlobal("location", { protocol: "https:" });

    storeSidebarState(false);

    expect(stored).toEqual([
      "__Host-devboard_sidebar=closed; SameSite=Lax; Path=/; Max-Age=31536000; Secure",
    ]);
  });

  test("over http, for development and tests, it has neither prefix nor Secure", () => {
    vi.stubGlobal("location", { protocol: "http:" });

    storeSidebarState(true);

    expect(stored).toEqual(["devboard_sidebar=open; SameSite=Lax; Path=/; Max-Age=31536000"]);
  });

  test.each([true, false])("the server reads back what the browser stored (open: %j)", (isOpen) => {
    vi.stubGlobal("location", { protocol: "https:" });

    storeSidebarState(isOpen);

    const [name, value] = (stored[0]?.split(";")[0] ?? "").split("=");
    expect(name).toBe(sidebarCookieName(true));
    expect(isSidebarOpen(value)).toBe(isOpen);
  });
});
