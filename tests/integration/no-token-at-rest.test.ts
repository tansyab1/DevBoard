import { sql } from "drizzle-orm";
import { createPrivateKey, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Database } from "@/platform/db";
import { githubConnection } from "@/platform/db/schema";
import { createInstallationTokens } from "@/platform/github/tokens";
import { createOutboundFetch, type OutboundFetch } from "@/platform/http/outbound";
import { JOBS } from "@/platform/jobs";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import { TOKEN_MARKER } from "@/tools/fake-github/auth";
import { startFakeGithub, type FakeGithub } from "@/tools/fake-github/server";
import { activeInstance, queue, settled, start } from "./support/jobs";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { insertApp, rows } from "./support/schema";

const postgres = setupPostgres();
let fake: FakeGithub;
beforeEach(async () => {
  fake = await startFakeGithub();
});
afterEach(() => fake.close());

const connect = ({ owner }: TestDatabase) =>
  owner.insert(githubConnection).values({ installationId: INSTALLATION_ID, status: "connected" });

const setStatus = ({ owner }: TestDatabase, status: "connected" | "excess_permissions") =>
  owner.update(githubConnection).set({ status });

/** Tokens as in `worker`: with the runtime role. `jwts` gets each JWT that leaves. */
function tokensFor({ app }: TestDatabase, jwts: string[] = []) {
  const outbound = createOutboundFetch({
    environment: "test",
    githubApiUrl: fake.urls.api,
    githubWebUrl: fake.urls.web,
  });
  const recorded: OutboundFetch = (url, init) => {
    jwts.push(new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "");
    return outbound(url, init);
  };
  return createInstallationTokens({
    config: { githubAppId: Number(fake.credentials.appId), githubApiUrl: fake.urls.api },
    appKey: createPrivateKey(fake.credentials.privateKey),
    database: app,
    fetch: recorded,
  });
}

/** Every table of every schema of ours that holds the text in any column. */
async function tablesWith(db: Database, text: string): Promise<string[]> {
  const tables = await rows<{ schema: string; name: string }>(
    db,
    sql`
      select n.nspname as schema, c.relname as name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
      order by 1, 2`,
  );
  const names = tables.map(({ schema, name }) => `${schema}.${name}`);
  expect(names).toEqual(expect.arrayContaining(["pgboss.job_common", "public.github_connection"]));
  const found: string[] = [];
  for (const { schema, name } of tables) {
    const table = sql`${sql.identifier(schema)}.${sql.identifier(name)}`;
    const hits = await db.execute(
      sql`select 1 from ${table} as t where strpos(t::text, ${text}) > 0 limit 1`,
    );
    if (hits.rows.length > 0) found.push(`${schema}.${name}`);
  }
  return found;
}

/** A line from the middle of the key. The first and last lines are the same in every key. */
const keyMarker = () => fake.credentials.privateKey.split("\n").at(5) ?? "";

test("no table holds the marker token", async () => {
  const database = await activeInstance(postgres);
  await connect(database);
  const jwts: string[] = [];
  const tokens = tokensFor(database, jwts);
  const { jobs, log } = await start(database);
  let used = "";
  // The worst case: the job fails, and its error holds the credentials.
  await jobs.work(
    JOBS.appSync.handledBy(async () => {
      used = await tokens.get();
      throw Object.assign(new Error(`Bearer ${used}`), { token: used, jwts, key: keyMarker() });
    }),
  );
  await queue(jobs, database.app, randomUUID());
  expect(await settled(database.app, "app-sync")).toMatchObject([{ state: "failed" }]);

  expect(used).toContain(TOKEN_MARKER);
  const [jwt = ""] = jwts;
  expect(jwt).toMatch(/^eyJ/);
  expect(keyMarker()).toHaveLength(64);
  for (const secret of [TOKEN_MARKER, used, jwt, keyMarker()]) {
    expect(await tablesWith(database.owner, secret)).toEqual([]);
    expect(log.join("")).not.toContain(secret);
  }

  // The search does find a token that is there.
  await insertApp(database, { description: `text ${used}` });
  expect(await tablesWith(database.owner, TOKEN_MARKER)).toEqual(["public.apps"]);
});

test("no token while the installation has too many permissions, also not from memory", async () => {
  const database = await activeInstance(postgres);
  await connect(database);
  const tokens = tokensFor(database);
  const first = await tokens.get();

  await setStatus(database, "excess_permissions");

  for (const each of [tokens, tokensFor(database)]) {
    await expect(each.get()).rejects.toMatchObject({ code: "excess_permissions" });
  }
  expect(fake.control.requests({ kind: "token" })).toHaveLength(1);

  await setStatus(database, "connected");
  expect(await tokens.get()).toBe(first);
});
