import { runInNewContext } from "node:vm";
import { describe, expect, test, vi } from "vitest";
import {
  DARK_SCREEN,
  parsePreference,
  preferenceCookie,
  readPreferences,
  storedPreferences,
  THEME_SCRIPT,
} from "./preferences";

const from = (cookies: Readonly<Record<string, string>>) =>
  readPreferences((name) => cookies[name]);

describe("reading", () => {
  test("without a cookie the theme is that of the system and the tables are compact", () => {
    expect(from({})).toEqual({ theme: "system", density: "compact" });
  });

  test.each(["light", "dark", "system"])("the theme %s is read", (theme) => {
    expect(from({ devboard_theme: theme }).theme).toBe(theme);
    expect(from({ "__Host-devboard_theme": theme }).theme).toBe(theme);
  });

  test.each(["compact", "comfortable"])("the density %s is read", (density) => {
    expect(from({ devboard_density: density }).density).toBe(density);
  });

  test.each([
    "",
    "Dark",
    " dark",
    "dark;",
    "blue",
    "constructor",
    "<script>",
    "%",
    "a".repeat(5000),
  ])("an invalid cookie means system: %j", (value) => {
    const cookies = { devboard_theme: value, devboard_density: value };

    expect(from(cookies)).toEqual({ theme: "system", density: "compact" });
  });

  test("the cookie with the prefix wins, also with an unknown value", () => {
    const planted = { devboard_theme: "dark" };

    expect(from({ ...planted, "__Host-devboard_theme": "light" }).theme).toBe("light");
    expect(from({ ...planted, "__Host-devboard_theme": "blue" }).theme).toBe("system");
  });

  test.each([undefined, null, 1, {}, ["dark"], { toString: () => "dark" }])(
    "a message with %j is not a theme",
    (value) => {
      expect(parsePreference("theme", value)).toBeUndefined();
    },
  );
});

describe("storing", () => {
  test("over https the cookies have the prefix and the flags of ADR-0003", () => {
    expect(preferenceCookie("theme", "dark", true)).toBe(
      "__Host-devboard_theme=dark; SameSite=Lax; Path=/; Max-Age=31536000; Secure",
    );
  });

  test("over http, for development and tests, they have neither prefix nor Secure", () => {
    expect(preferenceCookie("density", "comfortable", false)).toBe(
      "devboard_density=comfortable; SameSite=Lax; Path=/; Max-Age=31536000",
    );
  });

  test.each([true, false])("the browser reads back what it stored (https: %j)", (isSecure) => {
    const pair = (text: string) => text.split(";")[0];
    const cookies = [
      "other=dark",
      pair(preferenceCookie("theme", "dark", isSecure)),
      pair(preferenceCookie("density", "comfortable", isSecure)),
    ].join("; ");

    expect(storedPreferences(cookies)).toEqual({ theme: "dark", density: "comfortable" });
  });

  test("the browser tells a missing choice from the default", () => {
    expect(storedPreferences("")).toEqual({ theme: undefined, density: undefined });
  });
});

describe("the script before the first paint", () => {
  const run = (isDark: boolean) => {
    const add = vi.fn();
    const matchMedia = vi.fn(() => ({ matches: isDark }));
    runInNewContext(THEME_SCRIPT, {
      matchMedia,
      document: { documentElement: { classList: { add } } },
    });
    return { add, matchMedia };
  };

  test("sets the class on a dark screen", () => {
    const { add, matchMedia } = run(true);

    expect(matchMedia).toHaveBeenCalledWith(DARK_SCREEN);
    expect(add).toHaveBeenCalledExactlyOnceWith("dark");
  });

  test("changes nothing on a light screen", () => {
    expect(run(false).add).not.toHaveBeenCalled();
  });

  test("cannot end its element", () => {
    expect(THEME_SCRIPT).not.toContain("<");
  });
});
