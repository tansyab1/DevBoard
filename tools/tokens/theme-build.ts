import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dirname, "../..");

const TOKENS_PATH = join(REPO_ROOT, "design/tokens.json");
const BUILD_CONFIG = join(REPO_ROOT, "design/tools/style-dictionary.config.mjs");
const STYLE_DICTIONARY = join(REPO_ROOT, "node_modules/style-dictionary/bin/style-dictionary.js");

export interface CommandResult {
  readonly exitCode: number | null;
  readonly output: string;
}

export interface ThemeBuild extends CommandResult {
  /** Text of the generated theme.css, or null when the build wrote no file. */
  readonly themeCss: string | null;
}

export const readTokens = (): string => readFileSync(TOKENS_PATH, "utf8");

function withTokenFile<T>(tokens: string, action: (directory: string, tokenFile: string) => T): T {
  const directory = mkdtempSync(join(tmpdir(), "token-build-"));
  try {
    mkdirSync(join(directory, "design"));
    const tokenFile = join(directory, "design/tokens.json");
    writeFileSync(tokenFile, tokens);
    return action(directory, tokenFile);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function run(command: string, args: readonly string[], cwd: string): CommandResult {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, TOKENS_OUT: "out/", PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (result.error) throw result.error;
  return { exitCode: result.status, output: result.stdout + result.stderr };
}

/** Runs the build of `pnpm tokens:build` on the given token file, in a temporary directory. */
export function buildTheme(tokens: string): ThemeBuild {
  return withTokenFile(tokens, (directory) => {
    const result = run(
      process.execPath,
      [STYLE_DICTIONARY, "build", "--config", BUILD_CONFIG],
      directory,
    );
    const file = join(directory, "out/theme.css");
    return { ...result, themeCss: existsSync(file) ? readFileSync(file, "utf8") : null };
  });
}

/** Runs one script of `pnpm tokens:check` on the given token file. */
export function checkTokens(script: "check_tokens.py" | "contrast.py", tokens: string) {
  return withTokenFile(tokens, (directory, tokenFile) =>
    run("python3", [join(REPO_ROOT, "design/tools", script), tokenFile], directory),
  );
}
