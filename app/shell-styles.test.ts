import tailwindcss from "@tailwindcss/postcss";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postcss, { type AtRule, type Root } from "postcss";
import { beforeAll, describe, expect, it } from "vitest";
import { buildTheme, readTokens } from "@/tools/tokens/theme-build";

const read = (name: string) => readFileSync(join(import.meta.dirname, name), "utf8");
const RAW_VALUE = /#[\da-f]{3,8}\b|\b(?:oklch|oklab|rgba?|hsla?)\(|\b[\d.]+(?:px|r?em|m?s)\b/i;
const SHELL = ':root:has([data-slot="app-shell"])';

const REFERENCE = '@reference "./globals.css";';

let compiled: Root;
let theme: string;

beforeAll(async () => {
  theme = buildTheme(readTokens()).themeCss ?? "";
  const source = read("shell.css");
  expect(source).toContain(REFERENCE);
  const { root } = await postcss([tailwindcss({ optimize: false })]).process(
    source.replace(REFERENCE, `@import "tailwindcss" source(none);\n${theme}`),
    { from: join(import.meta.dirname, "shell.css") },
  );
  compiled = root;
});

/** Declarations of a selector under one media query, or under none. */
function styles(selector: string, media = "") {
  const found: Record<string, string> = {};
  compiled.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    rule.walkDecls((node) => {
      let within = "";
      for (let parent = node.parent; parent; parent = parent.parent as typeof parent) {
        if (parent.type === "atrule" && (parent as unknown as AtRule).name === "media") {
          within = (parent as unknown as AtRule).params;
        }
      }
      if (within === media)
        found[node.prop] = `${node.value}${node.important ? " !important" : ""}`;
    });
  });
  return found;
}

describe("the bars of the shell", () => {
  it("have no raw visual value, and only variables that the theme or this file defines", () => {
    const source = read("shell.css").replace(/\/\*[\s\S]*?\*\//g, "");

    expect(source).not.toMatch(RAW_VALUE);
    const used = [...source.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => `  ${name}: `);
    expect(used.filter((name) => !theme.includes(name) && !source.includes(name))).toEqual([]);
  });

  it("leave room for the bars, another sticky bar, a toast and 8 px (accessibility.md §2)", () => {
    expect(styles(SHELL)).toEqual({
      "scroll-padding-top": "calc(var(--top-bar) + var(--sticky-extra) + var(--space-2))",
      "scroll-padding-bottom": "calc(var(--bottom-bar) + var(--toast-inset) + var(--space-2))",
      "--top-bar": "var(--shell-top-bar-height)",
    });
    expect(styles(SHELL, "(width < 768px)")).toEqual({
      "--bottom-bar": "calc(var(--shell-tab-bar-height) + var(--safe-bottom))",
    });
  });

  it("leave room for the header row of the overview from 768 px, where the table shows", () => {
    const table = ':root:has([data-slot="overview-table"])';

    expect(styles(table, "(width >= 768px)")).toEqual({
      "--sticky-extra": "var(--table-header-height)",
    });
    expect(styles(table)).toEqual({});
  });

  it("leave room for the tabs of an app at every width", () => {
    expect(styles(':root:has([data-slot="tabs-list"].sticky)')).toEqual({
      "--sticky-extra": "var(--shell-tab-list-height)",
    });
  });

  it("move with the page at a height of 400 px or less, and need no room there", () => {
    const LOW = "(max-height: calc(0.25rem * 100))";

    expect(styles(":root", LOW)).toEqual({
      "--top-bar": "var(--space-0) !important",
      "--sticky-extra": "var(--space-0) !important",
      "--bottom-bar": "var(--space-0) !important",
    });
    for (const bar of ['[data-slot="top-bar"]', '[data-slot="table-header"].sticky']) {
      expect(styles(bar, LOW)).toEqual({
        position: "relative !important",
        inset: "auto !important",
      });
    }
  });
});
