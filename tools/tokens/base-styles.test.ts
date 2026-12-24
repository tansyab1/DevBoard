import tailwindcss from "@tailwindcss/postcss";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postcss, { type AtRule, type Container, type Root } from "postcss";
import { beforeAll, describe, expect, it } from "vitest";
import { buildTheme, readTokens, REPO_ROOT } from "./theme-build";

const GLOBALS_PATH = join(REPO_ROOT, "app/globals.css");
const THEME_IMPORT = '@import "./theme.css";';
const RAW_VALUE = /#[\da-f]{3,8}\b|\b(?:oklch|oklab|rgba?|hsla?)\(|\b[\d.]+(?:px|r?em|m?s)\b/gi;

function isInside(node: Container, params: string): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === "atrule" && (parent as AtRule).params === params) return true;
  }
  return false;
}

/** Declarations of every rule with this selector, inside or outside one media query. */
function styles(root: Root, selector: string, media?: string): Record<string, string> {
  const found: [string, string][] = [];
  root.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    if (isInside(rule, "(prefers-reduced-motion: reduce)") !== (media !== undefined)) return;
    rule.each((node) => {
      if (node.type !== "decl") return;
      found.push([node.prop, `${node.value}${node.important ? " !important" : ""}`]);
    });
  });
  return Object.fromEntries(found);
}

describe("base styles", () => {
  let source: string;
  let themeCss: string;
  let compiled: Root;

  beforeAll(async () => {
    source = readFileSync(GLOBALS_PATH, "utf8");
    themeCss = buildTheme(readTokens()).themeCss ?? "";
    expect(source).toContain(THEME_IMPORT);
    // The theme comes from a fresh build, so the test needs no app/theme.css.
    const input = `${source.replace(THEME_IMPORT, "")}\n${themeCss}
      @source inline("bg-card dark:bg-card text-muted-foreground animate-spin animate-pulse");
      @source inline("text-2xs text-xs text-sm text-base text-lg text-xl text-2xl text-3xl");
      @source inline("text-display");`;
    const result = await postcss([tailwindcss({ optimize: false })]).process(input, {
      from: GLOBALS_PATH,
    });
    compiled = result.root;
  });

  it("contains no raw visual value", () => {
    const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(withoutComments.match(RAW_VALUE)).toBeNull();
  });

  it("refers only to variables that the token build defines", () => {
    const used = [...source.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name);
    expect(used).not.toEqual([]);
    expect(used.filter((name) => !themeCss.includes(`  ${name}: `))).toEqual([]);
  });

  it("paints the page and the default border with semantic roles", () => {
    expect(styles(compiled, "body")).toMatchObject({
      "background-color": "var(--background)",
      color: "var(--foreground)",
    });
    expect(styles(compiled, "*")).toMatchObject({ "border-color": "var(--border)" });
  });

  it("sets the colour scheme of native controls for each theme", () => {
    expect(styles(compiled, ":root")).toMatchObject({ "color-scheme": "light" });
    expect(styles(compiled, ".dark")).toMatchObject({ "color-scheme": "dark" });
  });

  it("maps utilities to semantic roles, and dark: to the class .dark", () => {
    expect(styles(compiled, ".bg-card")).toEqual({ "background-color": "var(--card)" });
    expect(styles(compiled, ".text-muted-foreground")).toEqual({
      color: "var(--muted-foreground)",
    });
    const darkRules: string[] = [];
    compiled.walkRules(/dark\\:bg-card/, (rule) => {
      darkRules.push(rule.toString());
    });
    expect(darkRules.join()).toContain(".dark");
    expect(compiled.toString()).not.toContain("prefers-color-scheme");
  });

  it("shows focus as a solid ring outline with an offset", () => {
    expect(styles(compiled, ":focus-visible")).toEqual({
      outline: "var(--border-width-focus) solid var(--ring)",
      "outline-offset": "var(--space-0-5)",
    });
  });

  // design-system.md §3
  it.each([
    ["display", "tight", "display"],
    ["3xl", "tight", undefined],
    ["2xl", "tight", "heading"],
    ["xl", "snug", undefined],
    ["lg", "snug", undefined],
    ["base", "prose", undefined],
    ["sm", "body", undefined],
    ["xs", "body", undefined],
    ["2xs", "snug", undefined],
  ])("gives text-%s the line height %s and the tracking %s", (size, leading, tracking) => {
    const token = (name: string) => {
      const value = new RegExp(`^  ${name}: (.+);$`, "m").exec(themeCss)?.[1];
      expect(value, name).toBeDefined();
      return value;
    };
    const resolved = (value: string | undefined) =>
      value?.replace(/var\((--(?:leading|tracking)-\w+)\)/, (_, name: string) => token(name) ?? "");
    const { "line-height": lineHeight, "letter-spacing": letterSpacing } = styles(
      compiled,
      `.text-${size}`,
    );

    expect(resolved(lineHeight)).toBe(`var(--tw-leading, ${token(`--leading-${leading}`)})`);
    expect(resolved(letterSpacing)).toBe(
      tracking && `var(--tw-tracking, ${token(`--tracking-${tracking}`)})`,
    );
  });

  it("sets 14 px Inter for the page and the heading styles of the scale", () => {
    expect(styles(compiled, "body")).toMatchObject({
      "font-family": "var(--font-sans)",
      "font-size": "var(--text-sm)",
      "line-height": "var(--leading-body)",
    });
    for (const [heading, size, leading] of [
      ["h1", "2xl", "tight"],
      ["h2", "xl", "snug"],
      ["h3", "lg", "snug"],
    ] as const) {
      expect(styles(compiled, heading)).toMatchObject({
        "font-size": `var(--text-${size})`,
        "font-weight": "var(--font-weight-semibold)",
        "line-height": `var(--leading-${leading})`,
        "letter-spacing": "var(--tracking-heading)",
      });
    }
  });

  it("aligns the digits of tables and times", () => {
    for (const element of ["table", "time"]) {
      expect(styles(compiled, element)).toMatchObject({ "font-variant-numeric": "tabular-nums" });
    }
  });

  it("defines every type variable that it uses in the compiled style sheet", () => {
    const css = compiled.toString();
    const used = [...css.matchAll(/var\((--(?:font|text|leading|tracking)-[\w-]+)/g)];
    const missing = used.map(([, name]) => name).filter((name) => !css.includes(`  ${name}: `));
    expect(used).not.toEqual([]);
    expect([...new Set(missing)]).toEqual([]);
  });

  describe("with reduced motion", () => {
    const REDUCED = "reduce";

    it("allows only a short opacity fade", () => {
      expect(styles(compiled, "*", REDUCED)).toMatchObject({
        "transition-property": "opacity !important",
        "transition-duration": "var(--motion-duration-instant) !important",
        "animation-duration": "var(--motion-duration-instant) !important",
        "animation-iteration-count": "1 !important",
      });
    });

    it("removes the movement of entering and leaving overlays", () => {
      const reduced = styles(compiled, "*", REDUCED);
      for (const phase of ["enter", "exit"]) {
        for (const movement of ["translate-x", "translate-y", "scale", "rotate"]) {
          expect(reduced[`--tw-${phase}-${movement}`]).toBe("initial !important");
        }
      }
    });

    it("stops the spinner and the skeleton pulse", () => {
      expect(styles(compiled, ":root", REDUCED)).toMatchObject({
        "--animate-spin": "none",
        "--animate-pulse": "none",
      });
      expect(styles(compiled, ".animate-spin")).toEqual({ animation: "var(--animate-spin)" });
      expect(styles(compiled, ".animate-pulse")).toEqual({ animation: "var(--animate-pulse)" });
    });
  });
});
