import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it } from "vitest";

const folder = new URL("./", import.meta.url);

/**
 * Next.js and next-intl alone take about 148 of the 150 KB of JavaScript (NR-003). `Button`, `cn` or an icon in
 * a client file of S0 adds up to 32 KB, so the server renders them. `size-limit` measures the whole page.
 */
it("the client files of the sign-in page import nothing but React", () => {
  const clientFiles = readdirSync(folder)
    .filter((name) => /(?<!\.test)\.tsx?$/.test(name))
    .map((name) => [name, readFileSync(new URL(name, folder), "utf8")] as const)
    .filter(([, source]) => /^["']use client["']/m.test(source));

  expect(clientFiles.map(([name]) => name)).toEqual(["focus-on-load.tsx", "github-link.tsx"]);
  for (const [name, source] of clientFiles) {
    const imported = ts.preProcessFile(source).importedFiles.map(({ fileName }) => fileName);
    expect(imported, name).toEqual(["react"]);
  }
});
