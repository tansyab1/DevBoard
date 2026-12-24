import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { pathToFileURL } from "node:url";
import { ConfigError, getConfig, type Config } from "@/platform/config";
import { connectionOptions } from "@/platform/db/address";
import { describeError, MigrationError } from "@/platform/db/migration-error";
import { applyMigrations, rollbackLastMigration } from "@/platform/db/migrator";

interface CommandOptions {
  readonly print: (line: string) => void;
  readonly readSettings?: () => Config<"migrate">;
  readonly directory?: string;
}

/** Runs one command and returns the exit code. Prints names and codes only (ADR-0008). */
export async function runCommand(
  command: string | undefined,
  { print, readSettings = () => getConfig("migrate"), directory }: CommandOptions,
): Promise<number> {
  const options = () => {
    const { environment, databaseMigrationUrl } = readSettings();
    return connectionOptions("migrate", environment, databaseMigrationUrl);
  };
  try {
    switch (command) {
      case "up": {
        const names = await applyMigrations(options(), directory, (name) =>
          print(`Applied ${name}`),
        );
        if (names.length === 0) print("Nothing to apply");
        return 0;
      }
      case "down": {
        const name = await rollbackLastMigration(options(), directory);
        print(name === undefined ? "Nothing to undo" : `Undid ${name}`);
        return 0;
      }
      case "check":
        return checkMigrations();
      default:
        print("Usage: db/migrate.ts up | down | check");
        return 1;
    }
  } catch (error) {
    const isSafe = error instanceof ConfigError || error instanceof MigrationError;
    print(isSafe ? error.message : `migrate failed (${describeError(error)})`);
    return 1;
  }
}

/**
 * Up, down, up on a throwaway PostgreSQL 18, with a comparison of the schemas. These are the tests of
 * the migrations. Vitest fails if the file is missing.
 */
function checkMigrations(): number {
  const vitest = ["node_modules/vitest/vitest.mjs", "run", "--project", "integration"];
  const { status } = spawnSync(
    process.execPath,
    [...vitest, "tests/integration/migrations.test.ts"],
    { stdio: "inherit" },
  );
  return status ?? 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // For development, like Next.js does for `web`. A variable that is already set wins. The image has no
  // such file.
  if (existsSync(".env")) loadEnvFile(".env");
  process.exitCode = await runCommand(process.argv[2], {
    print: (line) => process.stdout.write(`${line}\n`),
  });
}
