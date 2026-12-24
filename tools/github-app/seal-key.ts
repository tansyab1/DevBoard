import { existsSync, readFileSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { text } from "node:stream/consumers";
import { ConfigError, getConfig } from "@/platform/config";
import { createSealedAppKey, parseAppKey } from "@/platform/seal";

const STANDARD_INPUT = "-";
const USAGE = `Usage: pnpm github:seal-key <private key file> <new sealed file>

Seals the private key of the GitHub App with APP_ENCRYPTION_KEY. Example:
  pnpm github:seal-key ~/Downloads/my-app.private-key.pem ../secrets/github-app.key.sealed

Use - as the first name to send the key through standard input. Never pass the key itself as an
argument: other users can see arguments, and the shell keeps them.`;

const NEXT_STEPS = `The key is sealed. Only your account can read the new file.

Next:
1. Put the path of the new file into GITHUB_APP_KEY_SEALED_FILE and start the worker.
2. When the worker runs, delete the plain key: the downloaded file and every copy, also in the trash
   and in backups. This command does not delete it.
3. Keep APP_ENCRYPTION_KEY apart from the sealed file, also in backups.

You need no copy of the plain key. If it is lost or may have leaked, create a new key in the settings
of the GitHub App, seal it, restart the worker, and delete the old key there.`;

/** Its message is written here, so it holds no key, path or argument. */
class CommandError extends Error {}

/** Runs a step on a file. Reports only the error code, because the message holds the path. */
function onFile<T>(problem: string, step: () => T): T {
  try {
    return step();
  } catch (error) {
    // The check of the new file failed. The error already names what is wrong.
    if (error instanceof ConfigError) throw error;
    throw new CommandError(`${problem} (${(error as NodeJS.ErrnoException).code})`);
  }
}

async function readKey(source: string): Promise<string> {
  if (source !== STANDARD_INPUT) {
    return onFile("The private key file cannot be read", () => readFileSync(source, "utf8"));
  }
  if (process.stdin.isTTY) {
    throw new CommandError("A terminal would show the key. Send it through a pipe or name a file.");
  }
  return text(process.stdin);
}

async function sealKey([source, target, ...others]: string[]): Promise<void> {
  if (!source || !target || others.length > 0) throw new CommandError(USAGE);

  // For development, like db/migrate.ts. A variable that is already set wins.
  if (existsSync(".env")) loadEnvFile(".env");
  const { encryptionKey } = getConfig("github-setup");

  const key = parseAppKey(await readKey(source));
  if (!key) {
    throw new CommandError(
      "The input is not a private RSA key in PEM form, of 2048 bits or more and without a passphrase.",
    );
  }
  onFile("The sealed file cannot be written. EEXIST means that it exists: choose a new name", () =>
    createSealedAppKey(target, key, encryptionKey),
  );
}

try {
  await sealKey(process.argv.slice(2));
  process.stdout.write(`${NEXT_STEPS}\n`);
} catch (error) {
  const isSafe = error instanceof CommandError || error instanceof ConfigError;
  process.stderr.write(`${isSafe ? error.message : "Failed for an unexpected reason."}\n`);
  process.exitCode = 1;
}
