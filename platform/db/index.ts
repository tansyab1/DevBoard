import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { getConfig, type Config } from "@/platform/config";
import { connectionOptions, type DatabaseProcess } from "./address";
import { applied } from "./applied";
import { errorCode } from "./migration-error";
import { MIGRATION_NAMES } from "./migration-names";

/** Typed access with the runtime role. `$client` is the pool; end it when the process stops. */
export type Database = NodePgDatabase & { readonly $client: Pool };

/** ADR-0007: `web` has 10 connections, and a purge or deletion counts on these limits. */
const MAX_CONNECTIONS = 10;
const STATEMENT_TIMEOUT_MS = 5_000;
const TRANSACTION_TIMEOUT_MS = 10_000;
const CONNECT_TIMEOUT_MS = 5_000;
/** Above the longest approved transaction: "Delete all data" may take 30 seconds (ADR-0007). */
const CHECKOUT_TIMEOUT_MS = 35_000;

/**
 * Opens a pool. The first query connects, so this fails only for a wrong address: in production that is
 * every one without checked TLS (NR-024). A process calls it at start, so that it stops then.
 */
export function openDatabase(
  processName: Exclude<DatabaseProcess, "migrate">,
  { environment, databaseUrl }: Pick<Config<"web">, "environment" | "databaseUrl">,
): Database {
  const pool = new Pool({
    ...connectionOptions(processName, environment, databaseUrl),
    max: MAX_CONNECTIONS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    options: `-c transaction_timeout=${TRANSACTION_TIMEOUT_MS}`,
  });
  // An idle connection was lost, for example because the database restarted. The pool has already
  // dropped it. Without a listener the process would end; the next query reports a real outage.
  pool.on("error", () => {});
  // The same for a connection in use. Its query or transaction fails, and that reports the outage.
  pool.on("connect", (client) => client.on("error", () => {}));
  limitCheckouts(pool);
  return drizzle(pool);
}

/**
 * PostgreSQL itself keeps the other limits, so they do not help when it is silent, for example after a
 * network failure. This one ends a connection that a query or transaction has held for too long. Then
 * the work fails, also a waiting `ROLLBACK`, and the pool can open a new connection.
 */
function limitCheckouts(pool: Pool): void {
  const timers = new WeakMap<PoolClient, NodeJS.Timeout>();
  pool.on("acquire", (client) => {
    timers.set(client, setTimeout(() => void client.end(), CHECKOUT_TIMEOUT_MS).unref());
  });
  pool.on("release", (_error, client) => clearTimeout(timers.get(client)));
}

let webDatabase: Database | undefined;

/** The one pool of `web`, opened at the first call. */
export function getWebDatabase(): Database {
  webDatabase ??= openDatabase("web", getConfig("web"));
  return webDatabase;
}

/** PostgreSQL's answers when the first migration has not run: no table, or no right to see it. */
const NOT_MIGRATED = ["42P01", "42501"];

/**
 * Whether every migration of this version has run. Newer ones do not matter, because an older image may
 * run on a newer schema. Throws when the database does not answer.
 */
export async function isSchemaCurrent(
  db: Database,
  expected: readonly string[] = MIGRATION_NAMES,
): Promise<boolean> {
  try {
    const rows = await db.select({ name: applied.name }).from(applied);
    const names = new Set(rows.map(({ name }) => name));
    return expected.every((name) => names.has(name));
  } catch (error) {
    if (NOT_MIGRATED.includes(errorCode(error) ?? "")) return false;
    throw error;
  }
}
