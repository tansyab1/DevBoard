import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const ESLINT = join(ROOT, "node_modules/eslint/bin/eslint.js");
const CONFIG = join(ROOT, "eslint.config.mjs");

const TSCONFIG = {
  compilerOptions: {
    target: "ES2024",
    lib: ["ES2024", "DOM"],
    module: "ESNext",
    moduleResolution: "bundler",
    types: ["node"],
    strict: true,
    noEmit: true,
    jsx: "react-jsx",
    allowJs: true,
    resolveJsonModule: true,
    paths: { "@/*": ["./*"] },
  },
  include: ["**/*.ts", "**/*.tsx"],
};

interface FileResult {
  filePath: string;
  messages: { ruleId: string | null; message: string }[];
}

function runEslint(cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [ESLINT, "--config", CONFIG, "--format", "json", "."],
      { cwd, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        // Exit code 1 means findings. Anything without a report is a crash.
        if (stdout.startsWith("[")) resolve(stdout);
        else reject(new Error(`ESLint gave no report: ${stderr}`, { cause: error }));
      },
    );
  });
}

/**
 * Lints a throwaway project with the real `eslint.config.mjs`, so that folders of later tasks can be
 * tested before they exist. Returns the rule IDs that report each file, without duplicates.
 */
export async function lintProject(files: Record<string, string>): Promise<Map<string, string[]>> {
  const cwd = await mkdtemp(join(tmpdir(), "eslint-rules-"));
  try {
    await symlink(join(ROOT, "node_modules"), join(cwd, "node_modules"));
    await writeFile(join(cwd, "tsconfig.json"), JSON.stringify(TSCONFIG));
    for (const [path, code] of Object.entries(files)) {
      await mkdir(dirname(join(cwd, path)), { recursive: true });
      await writeFile(join(cwd, path), code);
    }
    const results = JSON.parse(await runEslint(cwd)) as FileResult[];
    return new Map(
      results.map(({ filePath, messages }) => [
        filePath.slice(cwd.length + 1),
        [...new Set(messages.map(({ ruleId, message }) => ruleId ?? message))].sort(),
      ]),
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
