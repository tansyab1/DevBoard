import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { getTableColumns, getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getConstructionPlans, PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, expectTypeOf, test } from "vitest";
import type { Database } from "@/platform/db";
import { applyMigrations, rollbackLastMigration } from "@/platform/db/migrator";
import * as schema from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { setupPostgres, type TestDatabase } from "./support/postgres";

type Contract = components["schemas"];

const CHECK = "23514";
const UNIQUE = "23505";
const DENIED = "42501";
const MARKER = "marker-value";

const postgres = setupPostgres();

/** This migration with those before it, so that later ones do not change what these tests see. */
let upToCore: string;
let upToRoles: string;
beforeAll(() => {
  const copy = (...names: string[]) => {
    const folder = mkdtempSync(join(tmpdir(), "devboard-schema-"));
    for (const name of names) {
      cpSync(join("db", "migrations", name), join(folder, name), { recursive: true });
    }
    return folder;
  };
  upToRoles = copy("0001_roles");
  upToCore = copy("0001_roles", "0002_core");
});
afterAll(() => {
  for (const folder of [upToRoles, upToCore]) rmSync(folder, { recursive: true, force: true });
});

async function rows<T extends Record<string, unknown>>(
  database: Database,
  query: ReturnType<typeof sql>,
): Promise<T[]> {
  return (await database.execute(query)).rows as T[];
}

/** The SQLSTATE that PostgreSQL answers, or "accepted". */
async function answer(statement: PromiseLike<unknown>): Promise<unknown> {
  try {
    await statement;
    return "accepted";
  } catch (error) {
    return ((error as Error).cause as { code?: unknown }).code;
  }
}

/** Fails the test if a value that must be there is missing. */
function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("The value is missing");
  return value;
}

let repositories = 0;
const newApp = (values: Partial<typeof schema.apps.$inferInsert> = {}) => ({
  githubRepoId: ++repositories,
  ownerLogin: "some-owner",
  name: `repo-${repositories}`,
  isPrivate: false,
  isArchived: false,
  syncSlot: 0.5,
  ...values,
});

async function insertApp(
  { app }: TestDatabase,
  values: Parameters<typeof newApp>[0] = {},
): Promise<string> {
  const [row] = await app
    .insert(schema.apps)
    .values(newApp(values))
    .returning({ id: schema.apps.id });
  return present(row).id;
}

async function insertRun({ app }: TestDatabase): Promise<string> {
  const [row] = await app
    .insert(schema.syncRuns)
    .values({ trigger: "manual", scope: "all", total: 1 })
    .returning({ id: schema.syncRuns.id });
  return present(row).id;
}

/** Everything of one schema as PostgreSQL describes it. Statistics and rights have tests of their own. */
async function catalogue({ owner }: TestDatabase, name: string): Promise<string[]> {
  const found = await rows<{ line: string }>(
    owner,
    sql`
      WITH relation AS (
        SELECT c.oid, c.relname, c.relkind FROM pg_class c
        WHERE c.relnamespace = to_regnamespace(${name})
          -- pg-boss makes one per day, named after the day.
          AND c.relname !~ '^queue_stats_(\\d{8}|i1_\\d|\\d{8}_.*)$'
      )
      SELECT 'column ' || r.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
          || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
          || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS line
        FROM relation r
        JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
        LEFT JOIN pg_attrdef d ON d.adrelid = r.oid AND d.adnum = a.attnum
        WHERE r.relkind IN ('r', 'p')
      UNION ALL
      SELECT 'constraint ' || r.relname || '.' || k.conname || ' ' || pg_get_constraintdef(k.oid)
        FROM relation r JOIN pg_constraint k ON k.conrelid = r.oid
      UNION ALL
      SELECT 'index ' || pg_get_indexdef(r.oid) FROM relation r WHERE r.relkind IN ('i', 'I')
      UNION ALL
      SELECT 'other ' || r.relkind::text || ' ' || r.relname
        FROM relation r WHERE r.relkind NOT IN ('r', 'p', 'i', 'I')
      UNION ALL
      SELECT 'function ' || regexp_replace(pg_get_functiondef(p.oid), '\\s+', ' ', 'g')
        FROM pg_proc p WHERE p.pronamespace = to_regnamespace(${name})
      UNION ALL
      SELECT 'enum ' || t.typname || ' ' || string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)
        FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
        WHERE t.typnamespace = to_regnamespace(${name}) GROUP BY t.typname
      ORDER BY line`,
  );
  return found.map(({ line }) => line);
}

const drizzleTables = (Object.values(schema) as unknown[]).filter((one) => is(one, PgTable));

describe("the migration", () => {
  test("up, down, up gives the same schema, and down leaves nothing", async () => {
    const database = await postgres.createDatabase({ migrated: false });
    const options = { connectionString: database.ownerUrl };
    await applyMigrations(options, upToRoles);
    const before = await postgres.dumpSchema(database);

    expect(await applyMigrations(options, upToCore)).toEqual(["0002_core"]);
    const first = await postgres.dumpSchema(database);
    expect(await rollbackLastMigration(options, upToCore)).toBe("0002_core");
    expect(await postgres.dumpSchema(database)).toBe(before);
    await applyMigrations(options, upToCore);

    expect(await postgres.dumpSchema(database)).toBe(first);
    expect(first).toContain("CREATE TABLE public.apps");
  });

  test("makes the tables that the Drizzle schema describes", async () => {
    const [migrated, generated] = await Promise.all([
      postgres.createDatabase(),
      postgres.createDatabase({ migrated: false }),
    ]);
    const statements = await generateMigration(
      generateDrizzleJson({}),
      generateDrizzleJson(schema),
    );
    for (const statement of statements) await generated.owner.execute(sql.raw(statement));

    const expected = await catalogue(generated, "public");
    expect(expected.length).toBeGreaterThan(drizzleTables.length);
    expect(await catalogue(migrated, "public")).toEqual(expected);
  });
});

describe("the rights of the runtime role", () => {
  const ALL = "DELETE, INSERT, SELECT, UPDATE";

  test("are exactly these, table by table", async () => {
    const database = await postgres.createDatabase({ migrated: false });
    await applyMigrations({ connectionString: database.ownerUrl }, upToCore);

    // Every table, view and sequence, also one without a right, so that a forgotten one fails.
    const found = await rows<{ name: string; rights: string }>(
      database.owner,
      sql`
        SELECT c.oid::regclass::text AS name, concat_ws(', ',
          (SELECT string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type)
            FROM aclexplode(c.relacl) a
            WHERE a.grantee IN (0, 'devboard_app'::regrole)),
          (SELECT string_agg(a.privilege_type || ' ' || t.attname, ', ' ORDER BY t.attname)
            FROM pg_attribute t, aclexplode(t.attacl) a
            WHERE t.attrelid = c.oid AND a.grantee IN (0, 'devboard_app'::regrole))) AS rights
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
          AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'`,
    );

    expect(Object.fromEntries(found.map(({ name, rights }) => [name, rights]))).toEqual({
      apps: ALL,
      excluded_repositories: "DELETE, INSERT, SELECT",
      github_connection: ALL,
      granted_repositories: ALL,
      http_validators: ALL,
      instance_state: "SELECT, UPDATE",
      owner_profile: ALL,
      rate_limit_state: ALL,
      sessions: ALL,
      sync_pauses: ALL,
      sync_run_items: ALL,
      sync_runs: ALL,
      webhook_deliveries: ALL,
      worker_state: ALL,
      "migrations.applied": "SELECT",
      "pgboss.bam": "",
      "pgboss.instance": "DELETE, SELECT, UPDATE stopped_on",
      "pgboss.job": ALL,
      "pgboss.job_common": ALL,
      "pgboss.job_dependency": "DELETE, SELECT",
      "pgboss.queue": "INSERT, SELECT, UPDATE",
      "pgboss.queue_stats": "",
      "pgboss.schedule": "INSERT, SELECT, UPDATE",
      "pgboss.subscription": "",
      "pgboss.version":
        "SELECT, UPDATE cron_on, UPDATE flow_on, UPDATE monitor_backoff_on, UPDATE reindex_on",
      "pgboss.warning": "",
    });
  });

  test("allow two functions of pg-boss and no change of a schema", async () => {
    const { owner } = await postgres.createDatabase();
    const functions = await rows(
      owner,
      sql`
        SELECT p.proname AS name FROM pg_proc p
        WHERE p.pronamespace = to_regnamespace('pgboss')
          AND has_function_privilege('devboard_app', p.oid, 'EXECUTE') ORDER BY 1`,
    );
    expect(functions).toEqual([{ name: "create_queue" }, { name: "job_now" }]);
    const schemas = await rows(
      owner,
      sql`
        SELECT name, has_schema_privilege('devboard_app', name, 'CREATE') AS create,
          has_schema_privilege('devboard_app', name, 'USAGE') AS use
        FROM unnest(ARRAY['public', 'pgboss', 'migrations']) AS name`,
    );
    expect(schemas).toEqual(
      ["public", "pgboss", "migrations"].map((name) => ({ name, create: false, use: true })),
    );
  });
});

describe("what every table keeps to", () => {
  test("outside text has statistics 0", async () => {
    const { owner } = await postgres.createDatabase();
    // Every column and every index expression that can hold text, whatever its source.
    const found = await rows<{ name: string; sampled: boolean }>(
      owner,
      sql`
        SELECT c.relname || '.' || a.attname AS name,
          a.attstattarget IS DISTINCT FROM 0 AS sampled
        FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
        LEFT JOIN pg_index i ON i.indexrelid = c.oid
        WHERE c.relnamespace = 'public'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped
          AND a.atttypid::regtype::text ~ '^(text|character|json|xml|bytea|name|"char")'
          AND (c.relkind IN ('r', 'p') OR (i.indkey[a.attnum - 1] = 0))`,
    );
    expect(found.map(({ name }) => name)).toContain("apps.topics");
    expect(found.filter(({ sampled }) => sampled)).toEqual([]);
  });

  test("leaves no sample of a deleted name in the catalogue", async () => {
    const database = await postgres.createDatabase();
    const names = Array.from({ length: 50 }, (_, index) => `${MARKER}-${index % 5}`);
    for (const [index, name] of names.entries()) {
      await insertApp(database, {
        ownerLogin: `${name}-${index}`,
        name,
        description: name,
        topics: [name],
        licence: name,
        homepageUrl: `https://${name}.example`,
        configLinks: [{ label: name }],
      });
    }
    await database.owner.execute(sql`ANALYZE`);
    await database.app.delete(schema.apps);

    const samples = await rows<{ text: string }>(
      database.owner,
      sql`SELECT string_agg(pg_stats::text, ' ') AS text FROM pg_stats WHERE schemaname = 'public'`,
    );
    expect(samples[0]?.text).toContain("sync_generation");
    expect(samples[0]?.text).not.toContain(MARKER);
  });

  test("every time has a time zone", async () => {
    const { owner } = await postgres.createDatabase();
    const wrong = await rows(
      owner,
      sql`
        SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type IN ('timestamp without time zone',
          'time without time zone', 'time with time zone')`,
    );
    expect(wrong).toEqual([]);
  });

  test("every foreign key has an index that begins with its columns", async () => {
    const { owner } = await postgres.createDatabase();
    const keys = await rows<{ name: string; indexed: boolean }>(
      owner,
      sql`
        SELECT k.conname AS name, EXISTS (
          SELECT FROM pg_index i
          WHERE i.indrelid = k.conrelid AND i.indpred IS NULL
            AND (i.indkey::int2[])[0:cardinality(k.conkey) - 1] = k.conkey
        ) AS indexed
        FROM pg_constraint k WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace`,
    );
    expect(keys.length).toBeGreaterThanOrEqual(3);
    expect(keys.filter(({ indexed }) => !indexed)).toEqual([]);
  });

  test("a list of values is the same in Drizzle and in its check", async () => {
    const { owner } = await postgres.createDatabase();
    const checks = await rows<{ table: string; column: string; definition: string }>(
      owner,
      sql`
        SELECT c.relname AS table, a.attname AS column, pg_get_constraintdef(k.oid) AS definition
        FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        JOIN pg_attribute a ON a.attrelid = c.oid AND k.conkey = ARRAY[a.attnum]
        WHERE k.contype = 'c' AND k.connamespace = 'public'::regnamespace`,
    );
    const lists = drizzleTables.flatMap((table) =>
      Object.values(getTableColumns(table))
        .filter((column) => column.enumValues && column.enumValues.length > 0)
        .map((column) => ({
          table: getTableName(table),
          column: column.name,
          values: column.enumValues,
        })),
    );
    expect(lists.length).toBeGreaterThanOrEqual(13);
    for (const { table, column, values } of lists) {
      const inDatabase = checks
        .filter((one) => one.table === table && one.column === column)
        .map(({ definition }) => [...definition.matchAll(/'([^']*)'/g)].map((match) => match[1]));
      expect(inDatabase, `${table}.${column}`).toEqual([values]);
    }
  });

  test("the values that the API shows are those of its contract", () => {
    type Item = typeof schema.syncRunItems.$inferSelect;
    expectTypeOf<(typeof schema.SYNC_ERROR_CODES)[number]>().toEqualTypeOf<
      Contract["SyncErrorCode"]
    >();
    expectTypeOf<NonNullable<typeof schema.apps.$inferSelect.configStatus>>().toEqualTypeOf<
      Contract["AppStatus"]
    >();
    expectTypeOf<typeof schema.apps.$inferSelect.visibility>().toEqualTypeOf<
      Contract["App"]["visibility"]
    >();
    expectTypeOf<typeof schema.syncRuns.$inferSelect.status>().toEqualTypeOf<
      Contract["SyncRun"]["status"]
    >();
    expectTypeOf<Item["status"]>().toEqualTypeOf<Contract["SyncRunItem"]["status"]>();
    expectTypeOf<Item["deferredReason"]>().toEqualTypeOf<
      Contract["SyncRunItem"]["deferredReason"]
    >();
    expectTypeOf<typeof schema.githubConnection.$inferSelect.status>().toEqualTypeOf<
      Contract["GithubConnection"]["status"]
    >();
    expectTypeOf<typeof schema.rateLimitState.$inferSelect.resource>().toEqualTypeOf<
      Contract["RateLimit"]["resource"]
    >();
  });
});

describe("the instance", () => {
  test("has one row with the default settings, which the runtime role changes but never removes", async () => {
    const { app, owner } = await postgres.createDatabase();
    expect(await app.select().from(schema.instanceState)).toEqual([
      {
        onlyRow: true,
        status: "unconfigured",
        dataGeneration: 0,
        lastDeletionId: null,
        nextSlotNumber: 0,
        syncIntervalMinutes: 15,
        includeForks: false,
        includeArchived: true,
      },
    ]);
    await app.update(schema.instanceState).set({ status: "active", nextSlotNumber: 1 });

    expect(await answer(app.delete(schema.instanceState))).toBe(DENIED);
    expect(await answer(app.insert(schema.instanceState).values({}))).toBe(DENIED);
    expect(await answer(owner.insert(schema.instanceState).values({}))).toBe(UNIQUE);
    expect(await answer(owner.insert(schema.instanceState).values({ onlyRow: false }))).toBe(CHECK);
  });

  test.each([1, 0, 60])("refuses an interval of %i minutes", async (syncIntervalMinutes) => {
    const { app } = await postgres.createDatabase();
    expect(await answer(app.update(schema.instanceState).set({ syncIntervalMinutes }))).toBe(CHECK);
  });

  test("has one owner, one connection and one heartbeat at most", async () => {
    const { app } = await postgres.createDatabase();
    const now = new Date();
    const inserts = [
      (onlyRow: boolean) =>
        app.insert(schema.ownerProfile).values({ onlyRow, githubUserId: 1, login: "some-owner" }),
      (onlyRow: boolean) =>
        app.insert(schema.githubConnection).values({ onlyRow, status: "checking" }),
      (onlyRow: boolean) =>
        app.insert(schema.workerState).values({ onlyRow, startedAt: now, seenAt: now }),
    ];
    for (const insert of inserts) {
      expect(await answer(insert(true))).toBe("accepted");
      expect(await answer(insert(true))).toBe(UNIQUE);
      expect(await answer(insert(false))).toBe(CHECK);
    }
  });

  test("a session holds a hash and refuses the token itself", async () => {
    const { app } = await postgres.createDatabase();
    const token = randomBytes(32).toString("base64url");
    const session = (tokenHash: string) =>
      answer(app.insert(schema.sessions).values({ tokenHash, absoluteExpiresAt: new Date() }));
    const hash = createHash("sha256").update(token).digest("hex");

    expect(await session(token)).toBe(CHECK);
    expect(await session(hash)).toBe("accepted");
    expect(await session(hash)).toBe(UNIQUE);
  });
});

describe("an app", () => {
  test("names are unique without regard to case", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    await insertApp(database, { ownerLogin: "Some-Owner", name: "Repo" });
    const same = newApp({ ownerLogin: "some-owner", name: "REPO" });

    expect(await answer(app.insert(schema.apps).values(same))).toBe(UNIQUE);
    expect(await answer(app.insert(schema.apps).values({ ...same, name: "repo2" }))).toBe(
      "accepted",
    );
  });

  test("a repository is one app only", async () => {
    const database = await postgres.createDatabase();
    await insertApp(database, { githubRepoId: 5_000_000_000 });
    const again = newApp({ githubRepoId: 5_000_000_000 });
    expect(await answer(database.app.insert(schema.apps).values(again))).toBe(UNIQUE);
    const [row] = await database.app.select({ id: schema.apps.githubRepoId }).from(schema.apps);
    expect(row?.id).toBe(5_000_000_000);
  });

  test("is hidden exactly when it has the time of hiding", async () => {
    const { app } = await postgres.createDatabase();
    const insert = (values: Parameters<typeof newApp>[0]) =>
      answer(app.insert(schema.apps).values(newApp(values)));
    expect(await insert({ visibility: "hidden" })).toBe(CHECK);
    expect(await insert({ hiddenAt: new Date() })).toBe(CHECK);
    expect(await insert({ visibility: "hidden", hiddenAt: new Date() })).toBe("accepted");
  });

  test.each([
    ["a slot of 1", { syncSlot: 1 }],
    ["a slot below 0", { syncSlot: -0.1 }],
    ["fewer than 0 failures", { consecutiveFailures: -1 }],
    ["fewer than 0 stars", { stars: -1 }],
    ["links that are no list", { configLinks: {} as never }],
    ["an unknown status of the file", { configStatus: "abandoned" as never }],
  ])("refuses %s", async (_case, values) => {
    const { app } = await postgres.createDatabase();
    expect(await answer(app.insert(schema.apps).values(newApp(values)))).toBe(CHECK);
  });

  test("deleting it removes its validators and run items, and nothing of another app", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    const [gone, kept] = [await insertApp(database), await insertApp(database)];
    const runId = await insertRun(database);
    for (const appId of [gone, kept]) {
      await app.insert(schema.httpValidators).values({ appId, resource: "issues", etag: "x" });
      await app.insert(schema.syncRunItems).values({ runId, appId });
    }

    await app.delete(schema.apps).where(sql`${schema.apps.id} = ${gone}`);

    const appIds = async (table: typeof schema.httpValidators | typeof schema.syncRunItems) =>
      app.select({ appId: table.appId }).from(table);
    expect(await appIds(schema.httpValidators)).toEqual([{ appId: kept }]);
    expect(await appIds(schema.syncRunItems)).toEqual([{ appId: kept }]);
    expect(await app.select().from(schema.syncRuns)).toHaveLength(1);
  });

  test("a purged repository leaves its ID only", async () => {
    const { owner } = await postgres.createDatabase();
    const columns = await rows(
      owner,
      sql`
        SELECT column_name AS name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'excluded_repositories'`,
    );
    expect(columns).toEqual([{ name: "github_repo_id" }]);
  });
});

describe("sync", () => {
  test("error columns accept only listed codes", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    const appId = await insertApp(database);
    const runId = await insertRun(database);
    await app.insert(schema.syncRunItems).values({ runId, appId });
    const setCode = async (code: string) => [
      await answer(app.update(schema.apps).set({ lastErrorCode: code as never })),
      await answer(app.update(schema.syncRunItems).set({ errorCode: code as never })),
    ];

    for (const code of schema.SYNC_ERROR_CODES) {
      expect(await setCode(code)).toEqual(["accepted", "accepted"]);
    }
    for (const text of [`GET /repos/${MARKER} failed`, "unknown_code", ""]) {
      expect(await setCode(text)).toEqual([CHECK, CHECK]);
    }
  });

  test("no column can hold the message of an error", async () => {
    const { owner } = await postgres.createDatabase();
    const messages = await rows(
      owner,
      sql`
        SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name ~ '(message|detail|payload|body|stack)'`,
    );
    expect(messages).toEqual([]);
  });

  test("deleting a run removes its items, and an app is in a run once", async () => {
    const database = await postgres.createDatabase();
    const { app } = database;
    const item = { runId: await insertRun(database), appId: await insertApp(database) };
    await app.insert(schema.syncRunItems).values(item);
    expect(await answer(app.insert(schema.syncRunItems).values(item))).toBe(UNIQUE);

    await app.delete(schema.syncRuns);
    expect(await app.select().from(schema.syncRunItems)).toEqual([]);
  });

  test("a run never counts more results than it has items", async () => {
    const { app } = await postgres.createDatabase();
    const run = (succeeded: number, failed: number) =>
      answer(
        app
          .insert(schema.syncRuns)
          .values({ trigger: "import", scope: "all", total: 3, succeeded, failed }),
      );
    expect(await run(2, 1)).toBe("accepted");
    expect(await run(3, 1)).toBe(CHECK);
    expect(await run(-1, 0)).toBe(CHECK);
  });

  test("sync_pauses accepts worker_stop, outage, outage_partial and rate_limit only", async () => {
    const { app } = await postgres.createDatabase();
    const pause = (kind: string) =>
      answer(app.insert(schema.syncPauses).values({ kind: kind as never, startedAt: new Date() }));
    for (const kind of ["worker_stop", "outage", "outage_partial", "rate_limit"]) {
      expect(await pause(kind)).toBe("accepted");
    }
    expect(await pause("budget")).toBe(CHECK);
    expect(await pause("")).toBe(CHECK);
  });

  test("a pause cannot end before it starts", async () => {
    const { app } = await postgres.createDatabase();
    const [early, late] = [new Date(1_000), new Date(2_000)];
    const pause = (startedAt: Date, endedAt: Date) =>
      answer(app.insert(schema.syncPauses).values({ kind: "outage", startedAt, endedAt }));
    expect(await pause(early, late)).toBe("accepted");
    expect(await pause(early, early)).toBe("accepted");
    expect(await pause(late, early)).toBe(CHECK);
  });

  test("a validator names a resource and never an address", async () => {
    const database = await postgres.createDatabase();
    const appId = await insertApp(database);
    const lastModified = new Date("Wed, 23 Dec 2026 10:20:30 GMT");
    const insert = (resource: string) =>
      answer(database.app.insert(schema.httpValidators).values({ appId, resource, lastModified }));

    expect(await insert("issues")).toBe("accepted");
    expect(await insert(`/repos/${MARKER}/issues`)).toBe(CHECK);
    const [row] = await database.app.select().from(schema.httpValidators);
    expect(row?.lastModified?.toUTCString()).toBe("Wed, 23 Dec 2026 10:20:30 GMT");
  });

  test("the budget has a row for REST and one for GraphQL, with parts of tokens", async () => {
    const { app } = await postgres.createDatabase();
    const insert = (resource: string, used = 0) =>
      answer(
        app
          .insert(schema.rateLimitState)
          .values({ resource: resource as never, limit: 5_000, used, scheduledTokens: 1.25 }),
      );
    expect(await insert("rest")).toBe("accepted");
    expect(await insert("rest")).toBe(UNIQUE);
    expect(await insert("search")).toBe(CHECK);
    expect(await insert("graphql", -1)).toBe(CHECK);
    const [row] = await app.select().from(schema.rateLimitState);
    expect(row).toMatchObject({ scheduledTokens: 1.25, blockedUntil: null, resetAt: null });
  });

  test("a delivery is stored once, with codes instead of its content", async () => {
    const { app } = await postgres.createDatabase();
    const deliveryId = randomUUID();
    const insert = (values: Partial<typeof schema.webhookDeliveries.$inferInsert> = {}) =>
      answer(
        app
          .insert(schema.webhookDeliveries)
          .values({ deliveryId, event: "issue_comment", outcome: "queued", ...values }),
      );
    expect(await insert()).toBe("accepted");
    expect(await insert()).toBe(UNIQUE);
    expect(await insert({ deliveryId: randomUUID(), event: `${MARKER}/repo` })).toBe(CHECK);
    expect(await insert({ deliveryId: randomUUID(), outcome: "No such app" })).toBe(CHECK);
  });
});

describe("the schema of pg-boss", () => {
  test("is the one that the installed version makes itself", async () => {
    const [migrated, original] = await Promise.all([
      postgres.createDatabase(),
      postgres.createDatabase({ migrated: false }),
    ]);
    await original.owner.$client.query(getConstructionPlans("pgboss"));

    const expected = await catalogue(original, "pgboss");
    expect(expected.length).toBeGreaterThan(100);
    expect(await catalogue(migrated, "pgboss")).toEqual(expected);
    const version = ({ owner }: TestDatabase) =>
      rows(owner, sql`SELECT version FROM pgboss.version`);
    expect(await version(migrated)).toEqual(await version(original));
  });

  test("lets the runtime role queue, run, fail, schedule and maintain jobs", async () => {
    const { app } = await postgres.createDatabase();
    const boss = new PgBoss({
      db: { executeSql: (text, values) => app.$client.query(text, values as unknown[]) },
      migrate: false,
      persistWarnings: false,
      persistQueueStats: false,
      registerInstance: false,
      supervise: false,
    });
    const errors: unknown[] = [];
    boss.on("error", (error) => errors.push(error));
    await boss.start();
    try {
      await boss.createQueue("sync", { policy: "stately", retryLimit: 0, deleteAfterSeconds: 1 });
      await boss.createQueue("tick", { policy: "exclusive" });
      await boss.updateQueue("sync", { expireInSeconds: 300 });
      await boss.schedule("tick", "* * * * *");
      await boss.schedule("tick", "*/5 * * * *");

      const sent = { appId: randomUUID() };
      const done = present(
        await boss.send("sync", sent, { singletonKey: sent.appId, priority: 10 }),
      );
      expect(await boss.send("sync", sent, { singletonKey: sent.appId })).toBeNull();
      expect(await boss.fetch("sync")).toMatchObject([{ id: done, data: sent }]);
      await boss.complete("sync", done);

      const failed = present(await boss.send("sync", sent));
      await boss.fetch("sync");
      await boss.fail("sync", failed, { code: "timeout" });
      expect(await boss.findJobs("sync", { id: failed })).toMatchObject([{ state: "failed" }]);

      await boss.supervise();
      expect(await answer(app.execute(sql`DELETE FROM pgboss.job`))).toBe("accepted");
    } finally {
      await boss.stop({ graceful: false });
    }
    expect(errors).toEqual([]);
  });

  test.each([
    ["change a table", sql`ALTER TABLE pgboss.job ADD COLUMN extra int`],
    ["drop a table", sql`DROP TABLE pgboss.job`],
    ["create a table", sql`CREATE TABLE pgboss.other (id int)`],
    [
      "create a queue with a table of its own",
      sql`SELECT pgboss.create_queue('own', '{"policy": "stately", "partition": true}')`,
    ],
    [
      "replace a function",
      sql`CREATE OR REPLACE FUNCTION pgboss.job_now() RETURNS timestamptz AS 'SELECT now()' LANGUAGE sql`,
    ],
    ["pretend another schema version", sql`UPDATE pgboss.version SET version = 1`],
    [
      "leave a statement that the owner would run",
      sql`INSERT INTO pgboss.bam (name, version, table_name, command) VALUES ('x', 1, 'job', 'DROP TABLE apps')`,
    ],
    ["read or write warnings", sql`SELECT FROM pgboss.warning`],
    ["remove a queue", sql`DELETE FROM pgboss.queue`],
  ])("does not let the runtime role %s", async (_case, statement) => {
    const { app } = await postgres.createDatabase();
    expect(await answer(app.execute(statement))).toBe(DENIED);
  });
});
