import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll } from "vitest";
import { openDatabase, type Database } from "@/platform/db";
import { applyMigrations } from "@/platform/db/migrator";
import { certificatePath, PostgresContainer, removeForgotten, SUPERUSER } from "./container";
import { CONTAINER_HOOK_MS, startWithin, type ContainerStart } from "./start";

/** Runs the migrations. */
export const OWNER_ROLE = "devboard_owner";
/** The name that `db/migrations/0001_roles` gives the runtime role. */
export const RUNTIME_ROLE = "devboard_app";
const TEMPLATE = "devboard_template";

/** One database of one test. */
export interface TestDatabase {
  readonly name: string;
  /** Access with the runtime role, as in `web` and `worker`. Use it for the code under test. */
  readonly app: Database;
  /** Access with the owner role, as in `migrate`. Use it to look at the schema. */
  readonly owner: Database;
  readonly appUrl: string;
  readonly ownerUrl: string;
}

export interface TestPostgres {
  /** A new database with every migration, or without any if `migrated` is false. */
  createDatabase(options?: { migrated?: boolean }): Promise<TestDatabase>;
  /** `pg_dump` of the schema with its rights, and the rights on the database itself. */
  dumpSchema(database: TestDatabase): Promise<string>;
  /** Runs statements as superuser, for what the server itself owns. */
  asSuperuser(statements: string): Promise<void>;
  /** PEM text of the authority that signed the server certificate, or of one that did not. */
  certificate(name: "authority" | "other-authority"): Promise<string>;
}

/**
 * Starts one PostgreSQL 18 for the test file that calls it, and removes it after the last test.
 * Test files share nothing. Inside a file each test creates its own database, a fast copy of a migrated
 * one, so tests can also run at the same time.
 */
export function setupPostgres(): TestPostgres {
  let start: ContainerStart<StartedPostgreSqlContainer> | undefined;
  let server: Server | undefined;
  beforeAll(async () => {
    const password = randomBytes(16).toString("hex");
    start = startWithin(new PostgresContainer(password));
    server = await setUpServer(await start.ready, password);
  }, CONTAINER_HOOK_MS);
  // Vitest calls this also when the hook above has failed or taken too long.
  afterAll(async () => {
    await server?.closePools();
    await start?.cleanUp();
    await removeForgotten();
  }, CONTAINER_HOOK_MS);

  const running = () => {
    if (!server) throw new Error("PostgreSQL runs only inside tests and hooks of this file.");
    return server;
  };
  return {
    createDatabase: (options) => running().createDatabase(options),
    dumpSchema: (database) => running().dumpSchema(database),
    asSuperuser: (statements) => running().asSuperuser(statements),
    certificate: (name) => running().certificate(name),
  };
}

interface Server extends TestPostgres {
  closePools(): Promise<void>;
}

async function setUpServer(
  container: StartedPostgreSqlContainer,
  password: string,
): Promise<Server> {
  const pools: Database[] = [];

  const url = (role: string, database: string) =>
    `postgres://${role}:${password}@${container.getHost()}:${container.getPort()}/${database}`;

  async function asSuperuser(statements: string): Promise<void> {
    const client = new Client({ connectionString: url(SUPERUSER, SUPERUSER) });
    await client.connect();
    try {
      await client.query(statements);
    } finally {
      await client.end();
    }
  }

  function open(databaseUrl: string): Database {
    const database = openDatabase("web", { environment: "test", databaseUrl });
    pools.push(database);
    return database;
  }

  async function createDatabase({ migrated = true } = {}): Promise<TestDatabase> {
    const name = `test_${randomUUID().replaceAll("-", "")}`;
    const template = migrated ? TEMPLATE : "template1";
    await asSuperuser(`CREATE DATABASE ${name} OWNER ${OWNER_ROLE} TEMPLATE ${template}`);
    // Rights on a database are not copied from its template.
    if (migrated) await asSuperuser(copyDatabaseRights(name));
    const [appUrl, ownerUrl] = [url(RUNTIME_ROLE, name), url(OWNER_ROLE, name)];
    return { name, appUrl, ownerUrl, app: open(appUrl), owner: open(ownerUrl) };
  }

  // An ordinary role, so that the migrations are tested without the rights of a superuser.
  await asSuperuser(`CREATE ROLE ${OWNER_ROLE} LOGIN CREATEROLE PASSWORD '${password}'`);
  await asSuperuser(`CREATE DATABASE ${TEMPLATE} OWNER ${OWNER_ROLE}`);
  await applyMigrations({ connectionString: url(OWNER_ROLE, TEMPLATE) });
  await asSuperuser(`ALTER ROLE ${RUNTIME_ROLE} LOGIN PASSWORD '${password}'`);

  return {
    createDatabase,
    dumpSchema: ({ name }) => dumpSchema(container, name),
    asSuperuser,
    certificate: (name) => run(container, ["cat", certificatePath(name)]),
    closePools: async () => {
      await Promise.all(pools.map((pool) => pool.$client.end()));
    },
  };
}

const copyDatabaseRights = (name: string) => `
  REVOKE ALL ON DATABASE ${name} FROM PUBLIC;
  GRANT CONNECT ON DATABASE ${name} TO ${RUNTIME_ROLE};
`;

async function dumpSchema(container: StartedPostgreSqlContainer, name: string): Promise<string> {
  // Without a fixed key, each dump holds a random one.
  const dump = ["pg_dump", "-U", SUPERUSER, "--schema-only", "--restrict-key=devboard", name];
  const rights = `SELECT datacl FROM pg_database WHERE datname = '${name}'`;
  return [
    await run(container, dump),
    await run(container, ["psql", "-U", SUPERUSER, "-XAtc", rights]),
  ].join("\n");
}

async function run(container: StartedPostgreSqlContainer, command: string[]): Promise<string> {
  const { exitCode, stdout, stderr } = await container.exec(command);
  if (exitCode !== 0) throw new Error(`${command[0]} ended with ${exitCode}: ${stderr}`);
  return stdout;
}
