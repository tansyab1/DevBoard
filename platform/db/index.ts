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

const CONNECT_TIMEOUT_MS = 5_000;

interface Limits {
  readonly connections: number;
  readonly statementMs: number;
  readonly transactionMs: number;
  /** Above the longest transaction, because it is for a silent PostgreSQL only. */
  readonly checkoutMs: number;
  /** How often PostgreSQL looks, during a statement, whether the client has gone. 0 is never, its default. */
  readonly clientCheckMs: number;
}

/**
 * ADR-0007: `web` has 10 connections, and a purge or deletion counts on these limits. "Delete all data" may
 * take 30 seconds, so a checkout takes longer than that.
 */
const OWN_WORK: Limits = {
  connections: 10,
  statementMs: 5_000,
  transactionMs: 10_000,
  checkoutMs: 35_000,
  clientCheckMs: 0,
};
/**
 * Architecture section 8. A clean-up of pg-boss may wait 30 seconds for a lock, and then has to work.
 *
 * The next worker works 15 seconds after this one has died (ADR-0004), and a statement that waits for a lock
 * could still commit after that. So PostgreSQL looks often enough to end it before. This covers a connection
 * that was closed, as the kernel does for a killed process. It does not cover a silent break, for example a
 * cut network or a host without power: there a statement can still go on until its limit of 60 seconds.
 */
const PG_BOSS: Limits = {
  connections: 4,
  statementMs: 60_000,
  transactionMs: 60_000,
  checkoutMs: 65_000,
  clientCheckMs: 5_000,
};

type Address = Pick<Config<"web">, "environment" | "databaseUrl">;

/**
 * Opens a pool. The first query connects, so this fails only for a wrong address: in production that is
 * every one without checked TLS (NR-024). A process calls it at start, so that it stops then.
 */
export function openDatabase(
  processName: Exclude<DatabaseProcess, "migrate">,
  address: Address,
): Database {
  return drizzle(openPool(processName, address, OWN_WORK));
}

/**
 * The pool that only pg-boss in `worker` uses, for its own rows. Its longer limits are safe because it takes
 * no lock on `instance_state`. Our writes, also those that queue a job, belong to `openDatabase()`.
 */
export function openJobsPool(address: Address): Pool {
  return openPool("worker", address, PG_BOSS);
}

function openPool(
  processName: Exclude<DatabaseProcess, "migrate">,
  { environment, databaseUrl }: Address,
  { connections, statementMs, transactionMs, checkoutMs, clientCheckMs }: Limits,
): Pool {
  const pool = new Pool({
    ...connectionOptions(processName, environment, databaseUrl),
    max: connections,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    statement_timeout: statementMs,
    options: `-c transaction_timeout=${transactionMs} -c client_connection_check_interval=${clientCheckMs}`,
  });
  // An idle connection was lost, for example because the database restarted. The pool has already
  // dropped it. Without a listener the process would end; the next query reports a real outage.
  pool.on("error", () => {});
  // The same for a connection in use. Its query or transaction fails, and that reports the outage.
  pool.on("connect", (client) => client.on("error", () => {}));
  limitCheckouts(pool, checkoutMs);
  return pool;
}

/**
 * PostgreSQL itself keeps the other limits, so they do not help when it is silent, for example after a
 * network failure. This one ends a connection that a query or transaction has held for too long. Then
 * the work fails, also a waiting `ROLLBACK`, and the pool can open a new connection.
 */
function limitCheckouts(pool: Pool, limitMs: number): void {
  const timers = new WeakMap<PoolClient, NodeJS.Timeout>();
  pool.on("acquire", (client) => {
    timers.set(client, setTimeout(() => void client.end(), limitMs).unref());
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
