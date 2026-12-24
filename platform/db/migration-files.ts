import "server-only";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { MigrationError } from "./migration-error";

/** Relative to the folder in which the process starts: the repository, or the root of the image. */
export const MIGRATIONS_DIRECTORY = join("db", "migrations");

const NAME = /^\d{4}_[a-z\d_]+$/;
/** Snapshots that `drizzle-kit generate` compares the schema with. */
const SNAPSHOTS = "meta";

export interface Migration {
  readonly name: string;
  readonly up: string;
  readonly down: string;
  /** SHA-256 of `up`. Shows that a file was changed after it ran. */
  readonly checksum: string;
}

/** Reads `<n>_<name>/up.sql` and `down.sql` of every migration, in the order of their numbers. */
export async function readMigrations(directory = MIGRATIONS_DIRECTORY): Promise<Migration[]> {
  const folder = resolve(directory);
  const names = (await readdir(folder)).filter((name) => name !== SNAPSHOTS).toSorted();
  names.forEach((name, index) => {
    if (!NAME.test(name)) throw new MigrationError(name, "must be named <4 digits>_<name>");
    if (names[index - 1]?.slice(0, 4) === name.slice(0, 4)) {
      throw new MigrationError(name, "uses a number twice");
    }
  });
  return Promise.all(names.map((name) => readMigration(folder, name)));
}

async function readMigration(folder: string, name: string): Promise<Migration> {
  const read = (file: string) => readFile(join(folder, name, file), "utf8");
  const [up, down] = await Promise.all([read("up.sql"), read("down.sql")]).catch(() => {
    throw new MigrationError(name, "needs up.sql and down.sql");
  });
  if ([up, down].some(controlsTransaction)) {
    throw new MigrationError(name, "must not begin or end a transaction");
  }
  return { name, up, down, checksum: createHash("sha256").update(up).digest("hex") };
}

/** Comments, bodies of functions, texts and quoted names. */
const NOT_STATEMENTS =
  /--.*|\/\*[\s\S]*?\*\/|\$(\w*)\$[\s\S]*?\$\1\$|'(?:[^']|'')*'|"(?:[^"]|"")*"/g;
const TRANSACTION_CONTROL =
  /^\s*(begin|start|commit|end|rollback|abort|savepoint|release|prepare\s+transaction)\b/i;

/** The runner owns the transaction. A `COMMIT` in the file would leave a failed migration half-applied. */
const controlsTransaction = (text: string) =>
  text
    .replace(NOT_STATEMENTS, " ")
    .split(";")
    .some((statement) => TRANSACTION_CONTROL.test(statement));
