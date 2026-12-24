import "server-only";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ClientConfig } from "pg";
import { ConfigError, getConfig, type Environment } from "@/platform/config";
import { unreadable } from "@/platform/config/source";

/** The variable that holds the address of each process (architecture §8). */
const VARIABLES = {
  web: "DATABASE_URL",
  worker: "DATABASE_URL",
  migrate: "DATABASE_MIGRATION_URL",
} as const;
export type DatabaseProcess = keyof typeof VARIABLES;

const PARAMETERS = ["sslmode", "sslrootcert"];
/** The only mode that means the same in every version of `pg` and in `psql` and `pg_dump`. */
const VERIFIED = "verify-full";
const IN_PRODUCTION = "when DEVBOARD_ENV is production, which is also the default";

/**
 * Turns a database address into settings for `pg`, and refuses production without checked TLS (NR-024).
 * Throws a `ConfigError` that names the variable and never holds a part of the address.
 *
 * `pg` never gets the address itself. It would let parameters such as `host`, `ssl` or `uselibpqcompat`
 * replace what was checked here, and read a missing `sslmode` from `PGSSLMODE`.
 */
export function connectionOptions(
  processName: DatabaseProcess,
  environment: Environment,
  address: string,
): ClientConfig {
  const refuse: Refuse = (reason) => {
    throw new ConfigError(processName, [{ variable: VARIABLES[processName], reason }]);
  };

  // platform/config has checked that this is a postgres:// address with a host.
  const url = new URL(address);
  if ([...url.searchParams.keys()].some((name) => !PARAMETERS.includes(name))) {
    return refuse(`may have only the parameters ${PARAMETERS.join(" and ")}`);
  }

  const mode = url.searchParams.getAll("sslmode").join();
  if (environment === "production" && mode !== VERIFIED) {
    return refuse(`must use sslmode=${VERIFIED} ${IN_PRODUCTION}`);
  }
  if (!["", "disable", VERIFIED].includes(mode)) {
    return refuse(`must use sslmode=${VERIFIED} or sslmode=disable`);
  }

  return {
    ...addressParts(url, refuse),
    ssl: mode === VERIFIED && {
      // Said openly, so that NODE_TLS_REJECT_UNAUTHORIZED and Node's options cannot weaken it.
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      ...authority(url.searchParams.get("sslrootcert"), refuse),
    },
  };
}

/**
 * Throws a `ConfigError` if this process may not use its address. `web` and `worker` call it at start,
 * so that a wrong address ends the process and not its first query. It connects to nothing.
 */
export function checkDatabaseAddress(processName: Exclude<DatabaseProcess, "migrate">): void {
  const { environment, databaseUrl } = getConfig(processName);
  connectionOptions(processName, environment, databaseUrl);
}

type Refuse = (reason: string) => never;

/** The parts that the address has. `pg` uses its own default for each missing one. */
function addressParts(
  { hostname, port, username, password, pathname }: URL,
  refuse: Refuse,
): ClientConfig {
  const decode = (text: string) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return refuse("holds a wrong percent code");
    }
  };
  const database = pathname.slice(1);
  return {
    host: hostname.replace(/^\[(.+)\]$/, "$1"),
    ...(port && { port: Number(port) }),
    ...(username && { user: decode(username) }),
    ...(password && { password: decode(password) }),
    ...(database && { database: decode(database) }),
  };
}

/** The authority to trust instead of the public ones, from a PEM file. */
function authority(path: string | null, refuse: Refuse): { ca?: string } {
  if (path === null) return {};
  let ca: string;
  try {
    ca = readFileSync(path, "utf8");
  } catch (error) {
    return refuse(`has an sslrootcert that ${unreadable(error)}`);
  }
  try {
    new X509Certificate(ca);
  } catch {
    // Node would trust every public authority if the text were empty.
    return refuse("names an sslrootcert file without a certificate");
  }
  return { ca };
}
