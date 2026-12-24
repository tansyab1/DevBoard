import type { Stack } from "./stack";

const MODERN = ["TLSv1.2", "TLSv1.3"];
/** The health check of `db` comes from here. No other container can: this is the loopback of `db` itself. */
const INSIDE_DB = "127.0.0.1";
/** A login takes some milliseconds, so the looks are close together. */
const LOOKS = 20;
const PAUSE = "SELECT pg_sleep(0.05)";

/** One TCP connection to `db` at one moment. */
export interface Connection {
  /** The same in every look. */
  readonly id: string;
  readonly address: string;
  /** Before that, PostgreSQL 18 shows every connection as one without TLS, also one that has it. */
  readonly isLoggedIn: boolean;
  /** Whether it holds the lock of the one worker (ADR-0004). */
  readonly isLock: boolean;
  /** `none` without TLS. */
  readonly version: string;
}

const LOOK = `
  SELECT coalesce(json_agg(json_build_object(
    'id', pid || ' ' || backend_start,
    'address', host(client_addr),
    'isLoggedIn', state IS DISTINCT FROM 'starting',
    'isLock', EXISTS (
      SELECT 1 FROM pg_locks WHERE pg_locks.pid = activity.pid AND locktype = 'advisory' AND granted),
    'version', CASE WHEN ssl THEN version ELSE 'none' END)), '[]')
  FROM pg_stat_activity activity JOIN pg_stat_ssl USING (pid) WHERE client_addr IS NOT NULL`;

/** Several looks at every TCP connection to `db`, by the superuser, who comes through the socket. */
export async function lookAtConnections(stack: Stack): Promise<Connection[][]> {
  const statements = Array.from({ length: LOOKS }, () => ["-c", LOOK, "-c", PAUSE]).flat();
  const command = ["psql", "--username=postgres", "--dbname=devboard", "-At", ...statements];
  const lines = (await stack.exec("db", command)).split("\n").filter(Boolean);
  return lines.map((line) => JSON.parse(line) as Connection[]);
}

const isHealthCheck = ({ address, isLoggedIn }: Connection) => address === INSIDE_DB && !isLoggedIn;

/** Those of other containers that are logging in, so nobody can say yet whether they have TLS. */
export const undecided = (look: readonly Connection[]) =>
  look.filter((connection) => !connection.isLoggedIn && !isHealthCheck(connection));

/**
 * The connections that must not be there: all but those that logged in with TLS 1.2 or higher from a known
 * address. Only the health check of `db` may end without a login. `seen` is in the order of the looks.
 */
export function unexpected(seen: readonly Connection[], known: readonly string[]): Connection[] {
  const latest = new Map(seen.map((connection) => [connection.id, connection]));
  return [...latest.values()].filter(
    (connection) =>
      !isHealthCheck(connection) &&
      !(
        connection.isLoggedIn &&
        known.includes(connection.address) &&
        MODERN.includes(connection.version)
      ),
  );
}
