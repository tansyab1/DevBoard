import { sql } from "drizzle-orm";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { runCommand } from "@/db/migrate";
import { isSchemaCurrent, openDatabase, type Database } from "@/platform/db";
import { MIGRATION_NAMES } from "@/platform/db/migration-names";
import { applyMigrations, rollbackLastMigration } from "@/platform/db/migrator";
import { OWNER_ROLE, RUNTIME_ROLE, setupPostgres, type TestDatabase } from "./support/postgres";
import { proxyTo, type CleanUps } from "./support/proxy";

const MARKER = "marker-value";
const postgres = setupPostgres();

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "devboard-migrations-"));
  return () => rmSync(folder, { recursive: true, force: true });
});

/** Writes one migration to the folder of this test. */
function migration(name: string, up: string, down = "SELECT 1;"): void {
  mkdirSync(join(folder, name), { recursive: true });
  writeFileSync(join(folder, name, "up.sql"), up);
  writeFileSync(join(folder, name, "down.sql"), down);
}

const emptyDatabase = () => postgres.createDatabase({ migrated: false });
const up = ({ ownerUrl }: TestDatabase) => applyMigrations({ connectionString: ownerUrl }, folder);
const down = ({ ownerUrl }: TestDatabase) =>
  rollbackLastMigration({ connectionString: ownerUrl }, folder);

async function tables({ owner }: TestDatabase): Promise<unknown[]> {
  const { rows } = await owner.execute<{ tablename: string }>(
    sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  return rows.map(({ tablename }) => tablename);
}

/** The SQLSTATE that PostgreSQL answers, or "accepted". */
async function answer(database: Database, statement: ReturnType<typeof sql>): Promise<unknown> {
  try {
    await database.execute(statement);
    return "accepted";
  } catch (error) {
    return ((error as Error).cause as { code?: unknown }).code;
  }
}

test("the connection of a migration notices a silent network, because it has no other limit", async () => {
  const database = await emptyDatabase();
  const keepAlive = vi.spyOn(Socket.prototype, "setKeepAlive");
  migration("0001_things", "CREATE TABLE things (id int);", "DROP TABLE things;");
  await up(database);
  await down(database);
  expect(keepAlive.mock.calls).toEqual([
    [true, 30_000],
    [true, 30_000],
  ]);
});

describe("the migrations of DevBoard", () => {
  test("up, down, up gives the same schema", async () => {
    const database = await emptyDatabase();
    const options = { connectionString: database.ownerUrl };

    const applied = await applyMigrations(options);
    const first = await postgres.dumpSchema(database);
    const undone: string[] = [];
    for (;;) {
      const name = await rollbackLastMigration(options);
      if (name === undefined) break;
      undone.push(name);
    }
    const between = await postgres.dumpSchema(database);
    await applyMigrations(options);

    expect(applied[0]).toBe("0001_roles");
    expect(undone).toEqual(applied.toReversed());
    expect(first).toContain(RUNTIME_ROLE);
    expect(between).not.toContain(RUNTIME_ROLE);
    expect(await postgres.dumpSchema(database)).toBe(first);
  });

  test("refuse a runtime role that has more rights than data rights", async () => {
    const database = await emptyDatabase();
    await postgres.asSuperuser(`ALTER ROLE ${RUNTIME_ROLE} CREATEDB`);
    try {
      await expect(applyMigrations({ connectionString: database.ownerUrl })).rejects.toThrow(
        "Migration 0001_roles failed (SQLSTATE 42501)",
      );
    } finally {
      await postgres.asSuperuser(`ALTER ROLE ${RUNTIME_ROLE} NOCREATEDB`);
    }
  });

  test.each([
    ["owns the database", (name: string) => `ALTER DATABASE ${name} OWNER TO ${RUNTIME_ROLE}`],
    ["owns the schema", () => `ALTER SCHEMA public OWNER TO ${RUNTIME_ROLE}`],
    [
      "may create in the database",
      (name: string) => `GRANT CREATE ON DATABASE ${name} TO ${RUNTIME_ROLE}`,
    ],
    ["may create in the schema", () => `GRANT CREATE ON SCHEMA public TO ${RUNTIME_ROLE}`],
  ])("refuse a runtime role that %s", async (_case, statement) => {
    const database = await emptyDatabase();
    // As a superuser, because the owner role could not even begin in a database of another role.
    await postgres.asSuperuser(`ALTER ROLE ${OWNER_ROLE} SUPERUSER`);
    try {
      await database.owner.execute(sql.raw(statement(database.name)));
      await expect(applyMigrations({ connectionString: database.ownerUrl })).rejects.toThrow(
        "Migration 0001_roles failed (SQLSTATE 42501)",
      );
    } finally {
      await postgres.asSuperuser(`ALTER ROLE ${OWNER_ROLE} NOSUPERUSER`);
    }
  });
});

describe("the test support", () => {
  test("gives a copy the same schema and rights as the migrations", async () => {
    const [migrated, copy] = [await emptyDatabase(), await postgres.createDatabase()];
    await applyMigrations({ connectionString: migrated.ownerUrl });
    expect(await postgres.dumpSchema(copy)).toBe(await postgres.dumpSchema(migrated));
  });

  test("keeps databases of tests that run at the same time apart", async () => {
    const databases = await Promise.all(
      Array.from({ length: 8 }, () => postgres.createDatabase({ migrated: false })),
    );
    await Promise.all(
      databases.map(({ owner }) => owner.execute(sql`CREATE TABLE things (id int)`)),
    );
    expect(await Promise.all(databases.map(tables))).toEqual(databases.map(() => ["things"]));
  });
});

describe("the runtime role", () => {
  const DENIED = "42501";

  async function withTable(): Promise<TestDatabase> {
    // Not a copy of the template: the rights must come from the migration itself.
    const database = await emptyDatabase();
    await applyMigrations({ connectionString: database.ownerUrl });
    await database.owner.execute(
      sql`CREATE TABLE things (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text)`,
    );
    return database;
  }

  test("reads and writes the rows of tables that the owner creates later", async () => {
    const { app } = await withTable();
    await app.execute(sql`INSERT INTO things (name) VALUES ('a'), ('b')`);
    await app.execute(sql`UPDATE things SET name = 'c' WHERE name = 'a'`);
    await app.execute(sql`DELETE FROM things WHERE name = 'b'`);
    const { rows } = await app.execute(sql`SELECT name FROM things`);
    expect(rows).toEqual([{ name: "c" }]);
  });

  test("the runtime role cannot create a table", async () => {
    const { app } = await withTable();
    expect(await answer(app, sql`CREATE TABLE other (id int)`)).toBe(DENIED);
    expect(await answer(app, sql`CREATE TEMPORARY TABLE other (id int)`)).toBe(DENIED);
    expect(await answer(app, sql`CREATE SCHEMA other`)).toBe(DENIED);
  });

  test.each([
    ["change a table", sql`ALTER TABLE things ADD COLUMN extra int`],
    ["drop a table", sql`DROP TABLE things`],
    ["empty a table", sql`TRUNCATE things`],
    ["add an index", sql`CREATE INDEX ON things (name)`],
    ["change the record of migrations", sql`DELETE FROM migrations.applied`],
    ["become the owner", sql`SET ROLE devboard_owner`],
    ["make itself a superuser", sql`ALTER ROLE devboard_app SUPERUSER`],
    ["let itself create roles", sql`ALTER ROLE devboard_app CREATEROLE`],
    ["join the owner", sql`GRANT devboard_owner TO devboard_app`],
    ["create a role", sql`CREATE ROLE other`],
  ])("cannot %s", async (_name, statement) => {
    const { app } = await withTable();
    expect(await answer(app, statement)).toBe(DENIED);
  });

  // PostgreSQL answers these two with a warning instead of an error, so the result counts.
  test("cannot give itself more rights on a table or schema", async () => {
    const { app } = await withTable();
    await answer(app, sql`GRANT TRUNCATE ON things TO devboard_app`);
    await answer(app, sql`GRANT CREATE ON SCHEMA public TO devboard_app`);
    const { rows } = await app.execute(sql`
      SELECT has_table_privilege('things', 'TRUNCATE') AS truncate,
             has_schema_privilege('public', 'CREATE') AS create`);
    expect(rows).toEqual([{ truncate: false, create: false }]);
  });
});

describe("the runner", () => {
  test("a failing migration logs its name and SQLSTATE only", async () => {
    const database = await emptyDatabase();
    migration("0001_good", "CREATE TABLE good (id int);");
    migration("0002_bad", `CREATE TABLE half (id int); SELECT '${MARKER}'::int;`);
    migration("0003_later", "CREATE TABLE later (id int);");
    const lines: string[] = [];

    const exitCode = await runCommand("up", {
      directory: folder,
      print: (line) => lines.push(line),
      readSettings: () => ({ environment: "test", databaseMigrationUrl: database.ownerUrl }),
    });

    expect(exitCode).toBe(1);
    expect(lines).toEqual(["Applied 0001_good", "Migration 0002_bad failed (SQLSTATE 22P02)"]);
    // Nothing of the failed one is left, and the next one did not run.
    expect(await tables(database)).toEqual(["good"]);
  });

  test("continues after the cause of a failure is gone", async () => {
    const database = await emptyDatabase();
    migration("0001_a", "CREATE TABLE a (id int); SELECT 1/0;");
    await expect(up(database)).rejects.toThrow("SQLSTATE 22012");
    migration("0001_a", "CREATE TABLE a (id int);");
    expect(await up(database)).toEqual(["0001_a"]);
    expect(await up(database)).toEqual([]);
  });

  test("a migration that loses its connection leaves nothing, and the next run applies it", async () => {
    const database = await emptyDatabase();
    const cleanUps: CleanUps = [];
    onTestFinished(() => cleanUps.toReversed().forEach((cleanUp) => cleanUp()));
    const proxy = await proxyTo(database.ownerUrl, cleanUps);
    // The CREATE has run when the connection ends. PostgreSQL still works on the rest, and holds the lock.
    migration("0001_things", "CREATE TABLE things (id int); SELECT pg_sleep(2);");
    const lost = expect(up({ ...database, ownerUrl: proxy.url })).rejects.toThrow(
      "Migration 0001_things failed",
    );
    await vi.waitUntil(
      async () => {
        const { rows } = await database.owner.execute(sql`
          SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep'
            AND datname = current_database()`);
        return rows.length === 1;
      },
      { timeout: 60_000 },
    );
    proxy.disconnect();
    await lost;
    expect(await tables(database)).toEqual([]);

    expect(await up(database)).toEqual(["0001_things"]);
    expect(await tables(database)).toEqual(["things"]);
    expect(await up(database)).toEqual([]);
  });

  test("two runs at the same time apply each migration once", async () => {
    const database = await emptyDatabase();
    migration("0001_a", "SELECT pg_sleep(0.3); CREATE TABLE a (id int);");
    migration("0002_b", "CREATE TABLE b (id int);");
    const results = await Promise.all([up(database), up(database), up(database)]);
    expect(results.flat().toSorted()).toEqual(["0001_a", "0002_b"]);
  });

  test("a statement that cannot run in a transaction is refused and leaves nothing", async () => {
    const database = await emptyDatabase();
    migration("0001_a", "CREATE TABLE a (id int); CREATE INDEX CONCURRENTLY ON a (id);");
    await expect(up(database)).rejects.toThrow("Migration 0001_a failed (SQLSTATE 25001)");
    expect(await tables(database)).toEqual([]);
  });

  test("a failing down leaves the migration applied", async () => {
    const database = await emptyDatabase();
    migration("0001_a", "CREATE TABLE a (id int);", "DROP TABLE a; SELECT 1/0;");
    await up(database);
    await expect(down(database)).rejects.toThrow("Migration 0001_a failed (SQLSTATE 22012)");
    expect(await tables(database)).toEqual(["a"]);
    expect(await up(database)).toEqual([]);
  });

  test("down undoes one migration at a time", async () => {
    const database = await emptyDatabase();
    migration("0001_a", "CREATE TABLE a (id int);", "DROP TABLE a;");
    migration("0002_b", "CREATE TABLE b (id int);", "DROP TABLE b;");
    await up(database);
    expect(await down(database)).toBe("0002_b");
    expect(await tables(database)).toEqual(["a"]);
    expect(await down(database)).toBe("0001_a");
    expect(await down(database)).toBeUndefined();
  });

  test("refuses a migration that was changed after it ran", async () => {
    const database = await emptyDatabase();
    migration("0001_a", "CREATE TABLE a (id int);");
    await up(database);
    migration("0001_a", "CREATE TABLE a (id bigint);");
    await expect(up(database)).rejects.toThrow("Migration 0001_a was changed after it ran");
  });

  test("refuses a new migration that stands before one that ran", async () => {
    const database = await emptyDatabase();
    migration("0002_b", "CREATE TABLE b (id int);");
    await up(database);
    migration("0001_a", "CREATE TABLE a (id int);");
    await expect(up(database)).rejects.toThrow("Migration 0001_a stands before one that ran");
    expect(await tables(database)).toEqual(["b"]);
  });

  test("an older image accepts a newer schema, but cannot undo it", async () => {
    const database = await emptyDatabase();
    migration("0001_a", "CREATE TABLE a (id int);");
    migration("0002_b", "CREATE TABLE b (id int);");
    await up(database);
    rmSync(join(folder, "0002_b"), { recursive: true });
    expect(await up(database)).toEqual([]);
    await expect(down(database)).rejects.toThrow("Migration 0002_b has no files here");
  });

  test("refuses a renamed migration", async () => {
    const database = await emptyDatabase();
    migration("0001_a", "CREATE TABLE a (id int);");
    await up(database);
    rmSync(join(folder, "0001_a"), { recursive: true });
    migration("0001_b", "CREATE TABLE a (id int);");
    await expect(up(database)).rejects.toThrow("Migration 0001_a has no files here");
  });
});

describe("isSchemaCurrent", () => {
  test("is true for the runtime role after all migrations", async () => {
    const { app } = await postgres.createDatabase();
    expect(await isSchemaCurrent(app)).toBe(true);
  });

  test("is false before the first migration and when one is missing", async () => {
    const { app } = await emptyDatabase();
    expect(await isSchemaCurrent(app)).toBe(false);

    const { app: migrated } = await postgres.createDatabase();
    expect(await isSchemaCurrent(migrated, [...MIGRATION_NAMES, "9999_other"])).toBe(false);
  });

  test("fails when the database is down", async () => {
    const database = openDatabase("web", {
      environment: "test",
      databaseUrl: "postgres://user@127.0.0.1:1/none",
    });
    await expect(isSchemaCurrent(database)).rejects.toThrow();
    await database.$client.end();
  });
});

describe("the connection", () => {
  const production = (databaseUrl: string) =>
    openDatabase("web", { environment: "production", databaseUrl });

  /** The address with a checked certificate, and the authority to trust. */
  async function verified(url: string, name: "authority" | "other-authority"): Promise<string> {
    const file = join(folder, "ca.pem");
    writeFileSync(file, await postgres.certificate(name));
    return `${url}?sslmode=verify-full&sslrootcert=${encodeURIComponent(file)}`;
  }

  async function connectionError(url: string): Promise<unknown> {
    const database = production(url);
    try {
      await database.$client.query("SELECT 1");
      return "accepted";
    } catch (error) {
      return (error as { code?: unknown }).code;
    } finally {
      await database.$client.end();
    }
  }

  test("a database address without TLS is refused in production", async () => {
    const { appUrl, ownerUrl } = await postgres.createDatabase();
    expect(() => production(appUrl)).toThrow("DATABASE_URL must use sslmode=verify-full");

    const lines: string[] = [];
    const exitCode = await runCommand("up", {
      print: (line) => lines.push(line),
      readSettings: () => ({ environment: "production", databaseMigrationUrl: ownerUrl }),
    });
    expect(exitCode).toBe(1);
    expect(lines.join("\n")).toContain("DATABASE_MIGRATION_URL must use sslmode=verify-full");
    expect(lines.join("\n")).not.toContain(ownerUrl);
  });

  test("uses TLS 1.2 or higher with the certificate of the own authority", async () => {
    const { appUrl } = await postgres.createDatabase();
    const database = production(await verified(appUrl, "authority"));
    const { rows } = await database.execute<{ ssl: boolean; version: string }>(
      sql`SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()`,
    );
    await database.$client.end();
    expect(rows[0]?.ssl).toBe(true);
    expect(["TLSv1.2", "TLSv1.3"]).toContain(rows[0]?.version);
  });

  test("a certificate of another authority is refused", async () => {
    const { appUrl } = await postgres.createDatabase();
    const url = await verified(appUrl, "other-authority");
    expect(await connectionError(url)).toBe("UNABLE_TO_VERIFY_LEAF_SIGNATURE");
    expect(await connectionError(`${appUrl}?sslmode=verify-full`)).toBe(
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    );
  });

  test("a certificate for another host is refused", async () => {
    const { appUrl } = await postgres.createDatabase();
    const url = await verified(appUrl.replace("localhost", "127.0.0.1"), "authority");
    expect(await connectionError(url)).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
  });

  test("stops a long statement after 5 seconds and a transaction after 10", async () => {
    const { app } = await postgres.createDatabase();
    const { rows } = await app.execute(sql`
      SELECT current_setting('statement_timeout') AS statement,
             current_setting('transaction_timeout') AS transaction`);
    expect(rows).toEqual([{ statement: "5s", transaction: "10s" }]);
  });
});

describe("the command line", () => {
  test("says what it did", async () => {
    const { ownerUrl } = await emptyDatabase();
    migration("0001_a", "CREATE TABLE a (id int);", "DROP TABLE a;");
    const lines: string[] = [];
    const command = (name?: string, url = ownerUrl) =>
      runCommand(name, {
        directory: folder,
        print: (line) => lines.push(line),
        readSettings: () => ({ environment: "test", databaseMigrationUrl: url }),
      });

    const exitCodes = [];
    for (const name of ["up", "up", "down", "down", undefined]) exitCodes.push(await command(name));
    exitCodes.push(await command("up", `postgres://user:${MARKER}@127.0.0.1:1/${MARKER}`));

    expect(exitCodes).toEqual([0, 0, 0, 0, 1, 1]);
    expect(lines).toEqual([
      "Applied 0001_a",
      "Nothing to apply",
      "Undid 0001_a",
      "Nothing to undo",
      "Usage: db/migrate.ts up | down | check",
      "migrate failed (ECONNREFUSED)",
    ]);
  });

  const run = async (command: string, url: string) => {
    const program = join("node_modules", ".bin", "tsx");
    try {
      const { stdout } = await promisify(execFile)(
        program,
        ["--conditions=react-server", "db/migrate.ts", command],
        {
          env: {
            PATH: process.env.PATH,
            DEVBOARD_ENV: "test",
            DATABASE_MIGRATION_URL: url,
          } as never,
        },
      );
      return { exitCode: 0, output: stdout };
    } catch (error) {
      const { code, stdout } = error as { code: number; stdout: string };
      return { exitCode: code, output: stdout };
    }
  };

  test("applies and undoes migrations, and fails for an unknown command", async () => {
    const { ownerUrl } = await emptyDatabase();
    const applied = await run("up", ownerUrl);
    expect(applied.exitCode).toBe(0);
    expect(applied.output).toMatch(/^Applied 0001_roles$/m);
    expect(await run("down", ownerUrl)).toMatchObject({
      exitCode: 0,
      output: expect.stringMatching(/^Undid \d{4}_\w+\n$/) as string,
    });
    expect(await run("sideways", ownerUrl)).toEqual({
      exitCode: 1,
      output: "Usage: db/migrate.ts up | down | check\n",
    });
  });
});
