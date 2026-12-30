import tailwindcss from "@tailwindcss/postcss";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import postcss, { type AtRule, type Root } from "postcss";
import { prerender } from "react-dom/static";
import { beforeAll, describe, expect, it, vi } from "vitest";
import RootLayout from "@/app/layout";
import { buildTheme, readTokens, REPO_ROOT } from "@/tools/tokens/theme-build";

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve(new Map()),
  headers: () => Promise.resolve(new Headers()),
}));

const FONTS_PATH = join(REPO_ROOT, "app/fonts.css");
const GLOBALS_PATH = join(REPO_ROOT, "app/globals.css");
const THEME_IMPORT = '@import "./theme.css";';
const SUBSETS = ["latin", "latin-ext", "vietnamese"];
const FILE_URL = /url\(["']?([^"')]+)["']?\)/g;

interface FontFace {
  readonly family: string;
  readonly display: string;
  readonly files: readonly string[];
}

const unquote = (value: string) => value.replace(/^["']|["']$/g, "");

function readFontFaces(root: Root): FontFace[] {
  const faces: FontFace[] = [];
  root.walkAtRules("font-face", (rule: AtRule) => {
    const values = new Map<string, string>();
    rule.walkDecls((node) => void values.set(node.prop, node.value));
    faces.push({
      family: unquote(values.get("font-family") ?? ""),
      display: values.get("font-display") ?? "",
      files: [...(values.get("src") ?? "").matchAll(FILE_URL)].map(([, url]) => url ?? ""),
    });
  });
  return faces;
}

/** Value of a custom property on `:root` in the compiled style sheet. */
function rootVariable(root: Root, name: string): string | undefined {
  let value: string | undefined;
  root.walkDecls(name, (node) => {
    if (node.parent?.type === "rule" && node.parent.toString().startsWith(":root"))
      value = node.value;
  });
  return value;
}

/** Inside a render, because `preload()` of React does nothing elsewhere. */
const renderLayout = async () => {
  const { prelude } = await prerender(<RootLayout>content</RootLayout>);
  return new Response(prelude).text();
};

describe("typography", () => {
  let faces: FontFace[];
  let compiled: Root;

  beforeAll(async () => {
    faces = readFontFaces(postcss.parse(readFileSync(FONTS_PATH, "utf8")));
    const themeCss = buildTheme(readTokens()).themeCss ?? "";
    const input = `${readFileSync(GLOBALS_PATH, "utf8").replace(THEME_IMPORT, "")}\n${themeCss}
      @source inline("[font-family:var(--font-mono)]");`; // Tailwind leaves out unused variables.
    const result = await postcss([tailwindcss({ optimize: false })]).process(input, {
      from: GLOBALS_PATH,
    });
    compiled = result.root;
  });

  it("--font-sans resolves to Inter Variable", () => {
    const [family = ""] = (rootVariable(compiled, "--font-sans") ?? "").split(",");

    expect(unquote(family)).toBe("Inter Variable");
    expect(faces.map((face) => face.family)).toContain("Inter Variable");
  });

  it("--font-mono resolves to JetBrains Mono Variable", () => {
    const [family = ""] = (rootVariable(compiled, "--font-mono") ?? "").split(",");

    expect(unquote(family)).toBe("JetBrains Mono Variable");
    expect(faces.map((face) => face.family)).toContain("JetBrains Mono Variable");
  });

  it("no font is requested from another host", async () => {
    const files = faces.flatMap((face) => face.files);
    expect(files).toHaveLength(faces.length);
    for (const file of files) {
      expect(file).toMatch(/^\.\.\/node_modules\/@fontsource-variable\//);
      expect(existsSync(resolve(dirname(FONTS_PATH), file)), file).toBe(true);
    }
    const styles = [readFileSync(FONTS_PATH, "utf8"), compiled.toString()].join("\n");
    expect(styles).not.toMatch(/(?:url\(|@import\s+)["']?(?:https?:)?\/\//);
    expect(await renderLayout()).not.toMatch(/(?:href|src)="(?:https?:)?\/\//);
  });

  it("has two families, each with the Latin, Latin-ext and Vietnamese files only", () => {
    const expected = ["inter", "jetbrains-mono"].flatMap((family) =>
      SUBSETS.map((subset) => `${family}-${subset}-wght-normal.woff2`),
    );
    const names = faces.flatMap((face) => face.files.map((file) => file.split("/").at(-1)));

    expect(names.toSorted()).toEqual(expected.toSorted());
  });

  it("shows text in a fallback font while a font loads", () => {
    expect(new Set(faces.map((face) => face.display))).toEqual(new Set(["swap"]));
  });

  it("preloads only the Latin file of Inter", async () => {
    const preloads = (await renderLayout()).match(/<link[^>]+rel="preload"[^>]*>/g) ?? [];

    expect(preloads).toHaveLength(1);
    expect(preloads[0]).toContain("inter-latin-wght-normal");
    expect(preloads[0]).toContain('as="font"');
    expect(preloads[0]).toContain('type="font/woff2"');
    // Without this attribute the browser downloads the font a second time.
    expect(preloads[0]).toMatch(/crossorigin/i);
  });
});
