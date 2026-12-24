import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";

interface Result {
  readonly status: string;
  readonly error: string;
}
interface Report {
  readonly suites: readonly {
    readonly specs: readonly {
      readonly title: string;
      readonly tests: readonly {
        readonly results: readonly {
          readonly status: string;
          readonly errors: readonly { readonly message?: string }[];
        }[];
      }[];
    }[];
  }[];
}

const CONFIG = fileURLToPath(new URL("playwright.config.ts", import.meta.url));

/**
 * Runs `faults.nested.ts` with the settings of the real suites, and tells how each test ended. The
 * variables of this Playwright do not reach the other one.
 */
export async function runNested(environment: Readonly<Record<string, string>> = {}) {
  const { HOME = "", PATH = "", PLAYWRIGHT_BROWSERS_PATH } = process.env;
  const files = test.info().outputPath("nested");
  const child = spawn(
    process.execPath,
    ["node_modules/@playwright/test/cli.js", "test", "--config", CONFIG, "--output", files],
    {
      env: {
        HOME,
        PATH,
        NODE_ENV: "test",
        ...(PLAYWRIGHT_BROWSERS_PATH && { PLAYWRIGHT_BROWSERS_PATH }),
        ...environment,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const [output, errors] = await Promise.all([text(child.stdout), text(child.stderr)]);
  const start = output.indexOf("{");
  if (start < 0) throw new Error(`The nested run gave no report:\n${output}${errors}`);
  const report = JSON.parse(output.slice(start)) as Report;
  const results = new Map<string, Result>();
  for (const spec of report.suites.flatMap(({ specs }) => specs)) {
    const last = spec.tests[0]?.results.at(-1);
    const messages = last?.errors.map(({ message = "" }) => message) ?? [];
    results.set(spec.title, { status: last?.status ?? "missing", error: messages.join("\n") });
  }
  return { results, files, output };
}
