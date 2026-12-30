import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");

interface Manifest {
  version: string;
  packageManager?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const readJson = <T>(path: string) => JSON.parse(read(path)) as T;

const manifest = readJson<Manifest>("package.json");
const scripts = manifest.scripts ?? {};
const declared = { ...manifest.dependencies, ...manifest.devDependencies };

/** Commands that pnpm itself provides, so they are not scripts. */
const PNPM_BUILT_INS = new Set(["install", "audit"]);

/** Every `pnpm <name>` of constitution §2, read from the document so that a new row fails here. */
function constitutionCommands(): string[] {
  const section = read("specs/constitution.md").split("## 2. ")[1]?.split("\n## 3. ")[0] ?? "";
  const names = [...section.matchAll(/\bpnpm ([a-z][\w:-]*)/g)].map((match) => match[1] ?? "");
  return [...new Set(names)].filter((name) => !PNPM_BUILT_INS.has(name));
}

/** What constitution §2 says that a command runs. */
const COMMAND_BODIES: [script: string, body: string][] = [
  ["format:check", "prettier --check ."],
  ["lint", "eslint . --max-warnings 0"],
  ["typecheck", "tsc --noEmit"],
  ["test", "vitest run --project unit --project component --project integration"],
  ["test:unit", "vitest run --project unit"],
  ["test:component", "vitest run --project component"],
  ["test:integration", "vitest run --project integration"],
  [
    "test:coverage",
    "vitest run --coverage --project unit --project component --project integration",
  ],
  ["coverage:diff", "diff-cover coverage/lcov.info --compare-branch=origin/main --fail-under=80"],
  [
    "coverage:branches",
    "node tools/coverage/diff-branches.mjs coverage/lcov.info --base origin/main --min 80",
  ],
  ["coverage:critical", "node tools/coverage/critical.mjs coverage/lcov.info"],
  ["test:sim", "vitest run --project simulation"],
  ["test:e2e", "playwright test --project=chromium --project=firefox --project=webkit"],
  ["test:a11y", "playwright test --project=a11y"],
  ["test:visual", "playwright test --project=visual"],
  ["test:system", "vitest run --project system"],
  ["test:lighthouse", "lhci autorun"],
  ["build", "next build"],
  ["tokens:build", "style-dictionary build --config design/tools/style-dictionary.config.mjs"],
  ["tokens:check", "python3 design/tools/check_tokens.py && python3 design/tools/contrast.py"],
  ["api:lint", "redocly lint specs/api/openapi.yaml"],
  ["size", "size-limit"],
  ["stubs:check", "node tools/stubs/check.mjs"],
];

/** Versions of ADR-0001. A bare major stands for the majors that the ADR names without a patch. */
const ADR_VERSIONS: [name: string, version: string][] = [
  ["typescript", "6.0.3"],
  ["next", "16.5.3"],
  ["react", "19.3.1"],
  ["react-dom", "19.3.1"],
  ["tailwindcss", "4.3.5"],
  ["style-dictionary", "5.8.1"],
  ["lucide-react", "1.96.0"],
  ["@tanstack/react-query", "5.108.9"],
  ["@tanstack/react-virtual", "3.15.4"],
  ["@tanstack/react-table", "9.3.7"],
  ["react-hook-form", "7.94.0"],
  ["zod", "4.6.7"],
  ["next-intl", "4.17.5"],
  ["drizzle-orm", "0.45.4"],
  ["pg", "8.23.1"],
  ["pg-boss", "12.43.0"],
  ["@octokit/core", "7.0.8"],
  ["oauth4webapi", "3.8.9"],
  ["jose", "6.3.1"],
  ["unified", "11"],
  ["remark-gfm", "4"],
  ["remark-rehype", "11"],
  ["rehype-sanitize", "6"],
  ["yaml", "2.9.1"],
  ["smol-toml", "1.9.1"],
  ["pino", "10.4.0"],
  ["@prometheus-io/client", "0.16.1"],
  ["rate-limiter-flexible", "11.9.0"],
  ["vitest", "5.1.2"],
  ["@playwright/test", "1.66.1"],
  ["@axe-core/playwright", "4.14.1"],
  ["msw", "3.0.13"],
  ["eslint", "10"],
];

/** Packages that ADR-0001 names without a version. */
const ADR_UNVERSIONED = [
  "@fontsource-variable/inter",
  "@fontsource-variable/jetbrains-mono",
  "drizzle-kit",
  "@testing-library/react",
  "testcontainers",
  "eslint-plugin-boundaries",
  "prettier",
  "size-limit",
  "@lhci/cli",
];

const EXACT_VERSION = /^\d+\.\d+\.\d+(-[\w.]+)?$/;

function installedVersion(name: string): string | undefined {
  const path = `node_modules/${name}/package.json`;
  return existsSync(join(ROOT, path)) ? readJson<Manifest>(path).version : undefined;
}

describe("every command of constitution §2 exists in package.json", () => {
  test("the document is read", () => {
    expect(constitutionCommands()).toContain("format:check");
    expect(constitutionCommands()).toContain("github:seal-key");
  });

  test.each(constitutionCommands())("pnpm %s", (name) => {
    expect(Object.keys(scripts)).toContain(name);
  });

  test.each(COMMAND_BODIES)("pnpm %s runs what the constitution says", (name, body) => {
    expect(scripts[name]).toContain(body);
  });
});

describe("typescript strict flags are on", () => {
  test.each([
    "strict",
    "noUncheckedIndexedAccess",
    "noImplicitOverride",
    "noImplicitReturns",
    "noFallthroughCasesInSwitch",
    "noEmit",
  ])("%s", (flag) => {
    const config = readJson<{ compilerOptions: Record<string, unknown> }>("tsconfig.json");
    expect(config.compilerOptions[flag]).toBe(true);
  });
});

describe("every package of ADR-0001 is installed at its pinned version", () => {
  test.each(ADR_VERSIONS)("%s %s", (name, version) => {
    const installed = installedVersion(name);
    expect(declared[name]).toBe(installed);
    expect(version.includes(".") ? installed : installed?.split(".")[0]).toBe(version);
  });

  test.each(ADR_UNVERSIONED)("%s", (name) => {
    expect(declared[name]).toBeDefined();
    expect(installedVersion(name)).toBe(declared[name]);
  });

  test("no declared version is a range", () => {
    const ranges = Object.entries(declared).filter(([, version]) => !EXACT_VERSION.test(version));
    expect(ranges).toEqual([]);
  });

  test("Node and pnpm are pinned", () => {
    expect(read(".nvmrc").trim()).toBe("24.24.0");
    expect(manifest.packageManager).toMatch(/^pnpm@10\.\d+\.\d+/);
  });
});
