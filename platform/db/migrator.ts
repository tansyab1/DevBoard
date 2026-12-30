import "server-only";
import { eq, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client, type ClientConfig } from "pg";
import { applied } from "./applied";
import { describeError, MigrationError } from "./migration-error";
import { readMigrations, type Migration } from "./migration-files";

/** Any number will do, as long as every version of DevBoard uses the same one. */
const LOCK_KEY = 7_305_418_226;
/** For the wait behind another runner and for locks on tables. Then the run fails and can be repeated. */
const LOCK_TIMEOUT_MS = 60_000;
const CONNECT_TIMEOUT_MS = 10_000;
/**
 * A migration may take long, so nothing limits it, and on a silent network it would wait for ever. After this
 * time without a word the kernel asks the other side: with Node.js 24 every second, 10 times. So a dead
 * connection ends after about 40 seconds, and so does one whose network breaks for about 10 seconds while a
 * statement runs quietly. PostgreSQL then undoes that migration, and the run can be repeated.
 */
const KEEPALIVE_AFTER_MS = 30_000;

interface Session {
  readonly client: Client;
  readonly db: NodePgDatabase;
}

/**
 * Applies every migration that has not run yet, in order, and returns their names.
 * Each one runs in its own transaction together with its entry in `migrations.applied`, so it is applied
 * completely or not at all. The first failure stops the run. Throws `MigrationError`.
 */
export function applyMigrations(
  options: ClientConfig,
  directory?: string,
  onApplied: (name: string) => void = () => {},
): Promise<string[]> {
  return withLock(options, async (session) => {
    const migrations = await readMigrations(directory);
    const pending = findPending(migrations, await readApplied(session.db));
    for (const { name, up, checksum } of pending) {
      await runMigration(session, name, up, (db) => db.insert(applied).values({ name, checksum }));
      onApplied(name);
    }
    return pending.map(({ name }) => name);
  });
}

/** Undoes the newest migration that has run, and returns its name, or `undefined` if there is none. */
export function rollbackLastMigration(
  options: ClientConfig,
  directory?: string,
): Promise<string | undefined> {
  return withLock(options, async (session) => {
    const last = (await readApplied(session.db)).at(-1);
    if (!last) return undefined;
    const { name } = last;
    const migration = (await readMigrations(directory)).find((one) => one.name === name);
    if (!migration) throw new MigrationError(name, "has no files here");
    await runMigration(session, name, migration.down, (db) =>
      db.delete(applied).where(eq(applied.name, name)),
    );
    return name;
  });
}

/** Runs `work` on a connection of its own that holds the lock. PostgreSQL frees it with the connection. */
async function withLock<T>(options: ClientConfig, work: (session: Session) => Promise<T>) {
  const client = new Client({
    ...options,
    lock_timeout: LOCK_TIMEOUT_MS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEPALIVE_AFTER_MS,
  });
  // A connection lost between two statements. The next statement fails and reports it.
  client.on("error", () => {});
  try {
    await client.connect();
    const db = drizzle(client);
    await db.execute(sql`SELECT pg_advisory_lock(${LOCK_KEY}::bigint)`);
    await db.execute(sql`CREATE SCHEMA IF NOT EXISTS migrations`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS migrations.applied (
        name text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
      )`);
    return await work({ client, db });
  } finally {
    await client.end();
  }
}

const readApplied = (db: NodePgDatabase) =>
  db
    .select({ name: applied.name, checksum: applied.checksum })
    .from(applied)
    .orderBy(sql`${applied.name} COLLATE "C"`);

function findPending(
  migrations: readonly Migration[],
  done: Awaited<ReturnType<typeof readApplied>>,
): Migration[] {
  const known = new Map(migrations.map((migration) => [migration.name, migration]));
  const lastKnown = migrations.at(-1)?.name ?? "";
  for (const { name, checksum } of done) {
    const migration = known.get(name);
    // A newer one without files is fine: an older image runs on the newer schema (architecture §9).
    if (!migration && name <= lastKnown) throw new MigrationError(name, "has no files here");
    if (migration && migration.checksum !== checksum) {
      throw new MigrationError(name, "was changed after it ran");
    }
  }

  const doneNames = new Set(done.map(({ name }) => name));
  const pending = migrations.filter(({ name }) => !doneNames.has(name));
  const lastDone = done.at(-1)?.name ?? "";
  const late = pending.find(({ name }) => name < lastDone);
  if (late) throw new MigrationError(late.name, "stands before one that ran");
  return pending;
}

async function runMigration(
  { client, db }: Session,
  name: string,
  statements: string,
  record: (db: Pick<NodePgDatabase, "insert" | "delete">) => PromiseLike<unknown>,
): Promise<void> {
  try {
    await db.transaction(async (transaction) => {
      // The same connection, so this is part of the transaction.
      await client.query(statements);
      await record(transaction);
    });
  } catch (error) {
    throw new MigrationError(name, `failed (${describeError(error)})`);
  }
}
