import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import { allowedPackages } from "./allowed-packages.mjs";
import {
  DEVELOPMENT_PACKAGES,
  DOMAIN_PACKAGES,
  RUNTIME_PACKAGES,
  TYPE_PACKAGES,
} from "./packages.mjs";
import { ruleTester } from "./testing/rule-tester";

const options = [{ packages: ["next", "@scope/kit"] }];
const errors = [{ messageId: "package" }];

ruleTester.run("allowed-packages", allowedPackages, {
  valid: [
    { name: "accepts a package of the list", options, code: `import x from "next";` },
    { name: "accepts a path of a package", options, code: `import x from "@scope/kit/part";` },
    { name: "accepts Node.js", options, code: `import "node:fs"; import "path";` },
    { name: "accepts own files", options, code: `import "./a"; import "../b"; import "@/lib/c";` },
  ],
  invalid: [
    {
      name: "reports a package outside ADR-0001",
      options,
      code: `import _ from "lodash";`,
      errors,
    },
    { name: "reports a scope outside the list", options, code: `import "@scope/other";`, errors },
    { name: "reports a re-export", options, code: `export * from "lodash";`, errors },
    { name: "reports a dynamic import", options, code: `await import("lodash");`, errors },
    { name: "reports require", options, code: `require("lodash");`, errors },
    {
      name: "reports next/font",
      options,
      code: `import { Inter } from "next/font/google";`,
      errors: [{ messageId: "font" }],
    },
  ],
});

describe("the package lists", () => {
  const root = join(import.meta.dirname, "..", "..");
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };

  test("runtime code may import exactly the packages of a production install", () => {
    expect([...RUNTIME_PACKAGES].sort()).toEqual(Object.keys(manifest.dependencies).sort());
  });

  test("tools and tests may import exactly the development packages, or what their types describe", () => {
    const described = Object.keys(manifest.devDependencies).map((name) =>
      name.replace(/^@types\//, ""),
    );
    const known = new Set<string>(["node", ...RUNTIME_PACKAGES, ...TYPE_PACKAGES]);
    expect([...DEVELOPMENT_PACKAGES].sort()).toEqual(
      described.filter((name) => !known.has(name)).sort(),
    );
  });

  test("runtime code gets no development package", () => {
    const development = new Set<string>(DEVELOPMENT_PACKAGES);
    expect(RUNTIME_PACKAGES.filter((name) => development.has(name))).toEqual([]);
  });

  test("domain code gets no framework, database or network package", () => {
    const forbidden =
      /^(react|next|drizzle|pg|@octokit|@tanstack|radix|jose|oauth|server-only|pino)/;
    expect(DOMAIN_PACKAGES.length).toBeGreaterThan(0);
    expect(DOMAIN_PACKAGES.filter((name) => forbidden.test(name))).toEqual([]);
  });
});
