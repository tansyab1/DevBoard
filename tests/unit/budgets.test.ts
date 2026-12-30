import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { P95_LIMIT_MS } from "@/tests/load/support/limits.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** 1 KB is 1000 bytes, as size-limit counts and as browsers show it. */
const KB = 1_000;

/** The numbers of one row of the budget table, such as `[300, 50]` for "< 300 KB / < 50 KB". */
function budget(name: string): number[] {
  const section = read("specs/constitution.md").split("\n## 3. ")[1]?.split("\n## ")[0] ?? "";
  const row = section.split("\n").find((line) => line.startsWith(`| ${name} |`));
  if (!row) throw new Error(`Constitution §3 has no budget "${name}".`);
  const limits = row.split("|")[2] ?? "";
  return [...limits.matchAll(/[<≥] ([\d.]+)( s\b)?/g)].map(
    ([, number, seconds]) => Number(number) * (seconds ? 1_000 : 1),
  );
}

interface LighthouseConfig {
  readonly ci: {
    readonly collect: { readonly url: readonly string[]; readonly numberOfRuns: number };
    readonly assert: {
      readonly assertions: Readonly<Record<string, readonly [string, Record<string, unknown>]>>;
    };
    readonly upload?: unknown;
  };
}
const lighthouse = () => (JSON.parse(read("lighthouserc.json")) as LighthouseConfig).ci;

interface SizeResult {
  readonly name: string;
  readonly passed: boolean;
  readonly size: number;
  readonly sizeLimit: number;
}

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "devboard-budgets-"));
});
afterEach(() => rmSync(folder, { recursive: true }));

/** Bytes that gzip cannot make smaller, the same in every run. */
const incompressible = (length: number) =>
  Buffer.concat(
    Array.from({ length: Math.ceil(length / 32) }, (_, index) =>
      createHash("sha256").update(String(index)).digest(),
    ),
  ).subarray(0, length);

const PAGES = { "/(owner)/page": "/", "/(public)/sign-in/page": "/sign-in" };

/** The files of a Next.js build that page-sizes.mjs reads, with two pages of the given sizes. */
function writeBuild(size: { readonly js: number; readonly css: number }): void {
  const files: Record<string, string | Buffer> = {
    "package.json": JSON.stringify({ devDependencies: { "@size-limit/file": "*" } }),
    ".next/package.json": JSON.stringify({ type: "commonjs" }),
    ".next/static/chunks/page.js": incompressible(size.js),
    ".next/static/chunks/page.css": incompressible(size.css),
    ".next/static/chunks/on-demand.js": incompressible(900 * KB),
    ".next/app-path-routes-manifest.json": JSON.stringify({
      ...PAGES,
      "/api/v1/apps/route": "/api/v1/apps",
    }),
    ".next/diagnostics/route-bundle-stats.json": JSON.stringify(
      Object.values(PAGES).map((route) => ({
        route,
        firstLoadChunkPaths: [".next/static/chunks/page.js"],
      })),
    ),
  };
  for (const page of Object.keys(PAGES)) {
    const styles = { entryCSSFiles: { layout: [{ path: "static/chunks/page.css" }] } };
    files[`.next/server/app${page}_client-reference-manifest.js`] =
      `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};
       globalThis.__RSC_MANIFEST[${JSON.stringify(page)}] = ${JSON.stringify(styles)};`;
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}

/** What `pnpm size` runs, in the folder of the made-up build. */
function runSize() {
  const command = ["node_modules/size-limit/bin.js", "--config", join(ROOT, ".size-limit.js")];
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(ROOT, command[0] ?? ""), ...command.slice(1), "--json"],
    { cwd: folder, encoding: "utf8" },
  );
  const results = stdout.startsWith("[") ? (JSON.parse(stdout) as SizeResult[]) : [];
  return { status, output: stdout + stderr, results };
}
const limitOf = (results: readonly SizeResult[], name: string) =>
  results.find((result) => result.name.startsWith(name))?.sizeLimit;

describe("the configured budgets equal constitution §3", () => {
  test("bundle sizes", () => {
    writeBuild({ js: 1 * KB, css: 1 * KB });
    const { results } = runSize();
    const app = [limitOf(results, "/ JS"), limitOf(results, "/ CSS")];
    const signIn = [limitOf(results, "/sign-in JS"), limitOf(results, "/sign-in CSS")];
    expect(app).toEqual(budget("App screens, gzipped JS / CSS").map((size) => size * KB));
    expect(signIn).toEqual(budget("Sign-in, gzipped JS / CSS").map((size) => size * KB));
    expect(app).toHaveLength(2);
  });

  test("web vitals and Lighthouse scores", () => {
    const [lcp, , cls, fcp, tbt] = budget("LCP / INP / CLS / FCP / TBT");
    const [performance] = budget("Lighthouse performance");
    const accessibility = /Lighthouse a11y ≥ (\d+)/.exec(read("specs/constitution.md"))?.[1];
    const limits = Object.fromEntries(
      Object.entries(lighthouse().assert.assertions).map(([name, [level, options]]) => [
        name,
        [level, options.aggregationMethod, options.maxNumericValue ?? options.minScore],
      ]),
    );
    expect(limits).toEqual({
      "categories:performance": ["error", "median", Number(performance) / 100],
      "categories:accessibility": ["error", "median", Number(accessibility) / 100],
      "largest-contentful-paint": ["error", "median", lcp],
      "first-contentful-paint": ["error", "median", fcp],
      "total-blocking-time": ["error", "median", tbt],
      "cumulative-layout-shift": ["error", "median", cls],
      // Not a budget: a page that lost a file gives scores that say nothing, also in one run of five.
      "errors-in-console": ["error", "pessimistic", 1],
    });
  });

  test("answer times of the API", () => {
    const [reads, writes] = budget("API reads / writes, p95");
    expect(P95_LIMIT_MS).toEqual({ read: reads, write: writes });
  });
});

describe("pnpm size", () => {
  test("passes within the budgets, and leaves out parts that load on demand", () => {
    writeBuild({ js: 149 * KB, css: 29 * KB });
    const { status, output, results } = runSize();
    expect(output).toContain('"passed": true');
    expect(results.map(({ name }) => name.split(" (")[0])).toEqual([
      "/ JS",
      "/ CSS",
      "/sign-in JS",
      "/sign-in CSS",
    ]);
    expect(status).toBe(0);
  });

  test("200 KB of extra JavaScript fails", () => {
    writeBuild({ js: (149 + 200) * KB, css: 29 * KB });
    const { status, results } = runSize();
    const failed = results.filter(({ passed }) => !passed).map(({ name }) => name.split(" (")[0]);
    expect(failed).toEqual(["/ JS", "/sign-in JS"]);
    expect(status).toBe(1);
  });

  test("fails without a build, and when a file of a page is missing", () => {
    writeBuild({ js: KB, css: KB });
    rmSync(join(folder, ".next/static/chunks/page.css"));
    const incomplete = runSize();
    expect(incomplete.output).toContain("page.css");
    expect(incomplete.status).toBe(1);

    rmSync(join(folder, ".next"), { recursive: true });
    const absent = runSize();
    expect(absent.output).toContain("pnpm build");
    expect(absent.status).toBe(1);
  });
});

describe("lighthouserc.json", () => {
  test("measures only this machine, several times, and sends no report anywhere", () => {
    const { collect, upload } = lighthouse();
    expect(collect.url.length).toBeGreaterThan(0);
    for (const url of collect.url) expect(new URL(url).hostname).toBe("localhost");
    expect(collect.numberOfRuns % 2).toBe(1);
    expect(collect.numberOfRuns).toBeGreaterThanOrEqual(3);
    expect(upload).toBeUndefined();
  });

  /** What Lighthouse CI decides about five runs of which some have a first paint that is too late. */
  function judge(slowRuns: number) {
    mkdirSync(join(folder, ".lighthouseci"));
    writeFileSync(join(folder, "lighthouserc.json"), read("lighthouserc.json"));
    for (let run = 1; run <= 5; run += 1) {
      const firstPaint = run <= slowRuns ? 1_600 : 900;
      const metric = (numericValue: number) => ({ score: 1, numericValue });
      const report = {
        finalUrl: "https://localhost:43480/",
        categories: { performance: { score: 1 }, accessibility: { score: 1 } },
        audits: {
          "first-contentful-paint": metric(firstPaint),
          "largest-contentful-paint": metric(2_000),
          "total-blocking-time": metric(100),
          "cumulative-layout-shift": metric(0),
          "errors-in-console": { score: 1 },
        },
      };
      writeFileSync(join(folder, `.lighthouseci/lhr-${run}-1.json`), JSON.stringify(report));
    }
    const lhci = join(ROOT, "node_modules/@lhci/cli/src/cli.js");
    const { status, stderr } = spawnSync(process.execPath, [lhci, "assert"], {
      cwd: folder,
      encoding: "utf8",
    });
    return { status, stderr };
  }

  test("the median decides: two slow runs of five pass, three fail", () => {
    expect(judge(2).status).toBe(0);
    rmSync(join(folder, ".lighthouseci"), { recursive: true });
    const { status, stderr } = judge(3);
    expect(stderr).toContain("first-contentful-paint");
    expect(status).toBe(1);
  });
});
