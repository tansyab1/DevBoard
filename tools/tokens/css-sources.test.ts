import tailwindcss from "@tailwindcss/postcss";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import postcss from "postcss";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { boundarySettings } from "@/tools/eslint-rules/boundaries.mjs";
import { buildTheme, readTokens, REPO_ROOT } from "./theme-build";

/** Folders of the module boundaries that render nothing. Every other one must get its styles. */
const WITHOUT_UI = ["platform", "worker", "db", "i18n", "messages", "tools", "tests"];

const folders = [
  ...new Set(
    boundarySettings["boundaries/files"]
      .filter(({ pattern }) => pattern.includes("/"))
      .map(({ pattern }) => pattern.split("/")[0] ?? ""),
  ),
];
const uiFolders = folders.filter((folder) => !WITHOUT_UI.includes(folder));

const SCANNED = [
  ...uiFolders.flatMap((folder) => [`${folder}/probe.tsx`, `${folder}/a/(b)/[c]/probe.ts`]),
  "components/ui/probe.tsx",
  "features/inbox/ui/probe.tsx",
];
const IGNORED = [
  ...WITHOUT_UI.map((folder) => `${folder}/probe.tsx`),
  ...uiFolders.map((folder) => `${folder}/probe.test.tsx`),
  "lib/probe.test.ts",
  "docs/probe.md",
  "specs/probe.md",
  "README.md",
];
/** A class of its own for each file: `p-[1px]`, `p-[2px]`, … */
const paddingOf = (path: string) => `${[...SCANNED, ...IGNORED].indexOf(path) + 1}px`;

describe("the sources of the CSS", () => {
  let project: string;
  let css: string;

  beforeAll(async () => {
    project = mkdtempSync(join(tmpdir(), "css-sources-"));
    const write = (path: string, content: string) => {
      mkdirSync(dirname(join(project, path)), { recursive: true });
      writeFileSync(join(project, path), content);
    };
    symlinkSync(join(REPO_ROOT, "node_modules"), join(project, "node_modules"));
    for (const path of [...SCANNED, ...IGNORED]) {
      write(path, `export const probe = "p-[${paddingOf(path)}]";`);
    }
    write("app/theme.css", buildTheme(readTokens()).themeCss ?? "");
    const globals = join(project, "app/globals.css");
    cpSync(join(REPO_ROOT, "app/globals.css"), globals);
    const result = await postcss([tailwindcss({ base: project, optimize: false })]).process(
      readFileSync(globals, "utf8"),
      { from: globals },
    );
    css = result.css;
  });
  afterAll(() => rmSync(project, { recursive: true, force: true }));

  test("cover folders that exist in the module boundaries", () => {
    expect(uiFolders).toEqual(expect.arrayContaining(["app", "components", "features"]));
    expect(folders).toEqual(expect.arrayContaining(WITHOUT_UI));
  });

  test.each(SCANNED)("include %s", (path) => {
    expect(css).toContain(`padding: ${paddingOf(path)};`);
  });

  test.each(IGNORED)("leave out %s", (path) => {
    expect(css).not.toContain(`padding: ${paddingOf(path)};`);
  });
});
