import { and, eq, sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as purgeRoute from "@/app/api/v1/apps/[appId]/purge/route";
import * as appRoute from "@/app/api/v1/apps/[appId]/route";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { deleteAppData } from "@/features/portfolio/application";
import { purgeApp } from "@/features/portfolio/application/purge";
import { changeSyncInterval, startSyncRun } from "@/features/sync/application";
import { createResultWriter } from "@/features/sync/application/record-result";
import { lockApp, readSyncStart } from "@/features/sync/infrastructure/store";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { deleteWithLock, signInWithLock, writeWithLock } from "@/platform/db/instance-lock";
import * as schema from "@/platform/db/schema";
import { logger } from "@/platform/logging";
import { webJobs } from "@/platform/jobs";
import { createFactories, type AppRow } from "@/tests/factories";
import { insertRows, writeRows } from "@/tests/factories/write";
import { expectContractResponse } from "@/tests/helpers/contract";
import { loadFixture } from "@/tests/load/fixture";
import {
  backendOf,
  deletionFirst,
  track,
  type Tracked,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import { tick } from "@/worker/handlers/tick";
import { ago, HOUR, SCHEDULED, SHARED, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { jobRows, LOCK, queue, tablesWith } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { insertApp, present } from "./support/schema";
import { APP_URL, captureLog, newClient, OWNER, stubWebSettings } from "./support/web";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
/** What Next.js does once the answer has been sent. Outside a request of Next.js, `after` fails. */
const { later } = vi.hoisted(() => ({ later: [] as (() => unknown)[] }));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void later.push(task) }));

const PATH = "/api/v1/apps/{appId}/purge";
const NO_ID = "00000000-0000-4000-8000-000000000000";
const RELEASES = "GET /repos/{owner}/{repo}/releases";
const PERSON = "demo-contributor";
const { excludedRepositories, grantedRepositories, githubUsers, apps, activityItems } = schema;

const postgres = setupPostgres();
let world: SyncWorld;
let db: Database;
let cookie: string;
let lines: Record<string, unknown>[];
let events: Record<string, unknown>[];

async function useDatabase(database: Database): Promise<void> {
  db = database;
  getWebDatabase.mockReturnValue(db);
  const token = await signInWithLock(db, (tx) => createSession(tx, OWNER));
  cookie = present(sessionCookie(token, APP_URL).split(";")[0]);
}

beforeEach(async () => {
  stubWebSettings();
  lines = captureLog();
  events = [];
  later.length = 0;
  vi.spyOn(logger, "audit").mockImplementation((_, fields) => void events.push(fields ?? {}));
  world = await startSyncWorld(postgres, 2);
  await useDatabase(world.app);
});
afterEach(async () => {
  await (await webJobs(world.app)).stop({ timeoutMs: 1_000 });
});

const headers = (): Record<string, string> => ({
  "Sec-Fetch-Site": "same-origin",
  ...newClient(),
  Cookie: cookie,
});
const contextOf = (appId: string) => ({ params: Promise.resolve({ appId }) });

function purge(appId = world.appIdOf(), sent = headers()): Promise<Response> {
  const request = new Request(new URL("/api/v1/apps/one/purge", APP_URL), {
    method: "POST",
    headers: sent,
  });
  return purgeRoute.POST(request, contextOf(appId));
}
const accept = (answer: Response) =>
  expectContractResponse(answer, { method: "POST", path: PATH, status: 204 });
async function refuse(answer: Response, status: number, code: string) {
  await expectContractResponse(answer, { method: "POST", path: PATH, status });
  expect(await answer.json()).toMatchObject({ code });
}
const change = (visibility: "visible" | "hidden", appId = world.appIdOf()) =>
  appRoute.PATCH(
    new Request(new URL("/api/v1/apps/one", APP_URL), {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...headers() },
      body: JSON.stringify({ visibility }),
    }),
    contextOf(appId),
  );
const hidden = (index = 0) =>
  world.setApp({ visibility: "hidden", hiddenAt: new Date(), syncGeneration: 1 }, index);
const runLater = async () => {
  for (const task of later.splice(0)) await task();
};
const runTick = async () => {
  const { signal } = new AbortController();
  const context = { ...world.context, ticks: { finished: () => {} } };
  await tick(context as never).run(null, { jobId: "", signal, write: writeWithLock });
};
const appIds = async () => (await world.owner.select({ id: apps.id }).from(apps)).map((a) => a.id);
const excluded = async () =>
  (await world.owner.select().from(excludedRepositories)).map((row) => row.githubRepoId);
const logins = async () =>
  (await world.owner.select().from(githubUsers)).map(({ login }) => login).toSorted();
const succeeded = (appId = world.appIdOf()) => ({
  ...{ action: "purge", actor: "owner", result: "success", appId },
  requestId: expect.stringMatching(/^[\da-f-]{36}$/) as string,
});
const failed = () => ({ ...succeeded(), result: "failed" });

type Table = Record<string, Record<string, unknown>[]>;
/** Every row of every table of DevBoard, in a fixed order. */
async function contents(): Promise<Table> {
  const { rows: tables } = await world.owner.execute<{ name: string }>(
    sql`select tablename as name from pg_tables where schemaname = 'public' order by 1`,
  );
  const found: Table = {};
  for (const { name } of tables) {
    const { rows } = await world.owner.execute<{ row: Record<string, unknown> }>(
      sql`select to_jsonb(t) as row from ${sql.identifier(name)} t order by t::text`,
    );
    found[name] = rows.map(({ row }) => row);
  }
  return found;
}

/**
 * What a purge does with the rows of each table. The database gives the list of tables, so a new one makes
 * the test fail until somebody has decided.
 */
const DECISIONS = {
  ...{ apps: "deleted", granted_repositories: "deleted", http_validators: "deleted" },
  ...{ sync_run_items: "deleted", repo_documents: "deleted", milestones: "deleted" },
  ...{ releases: "deleted", packages: "deleted", app_contributors: "deleted" },
  ...{ activity_items: "deleted", inbox_dismissals: "deleted", metric_snapshots: "deleted" },
  ...{ star_history_days: "deleted", star_backfills: "deleted" },
  // The only thing that stays, and the only column.
  excluded_repositories: "gets the ID",
  usage_events: "loses the ID",
  // A person of no other app goes, in a step of its own.
  github_users: "deleted if unused",
  // Nothing in these says which app it was (architecture §6, "Where a name could persist").
  ...{ sync_runs: "stays", instance_state: "stays", owner_profile: "stays", sessions: "stays" },
  ...{ github_connection: "stays", rate_limit_state: "stays", worker_state: "stays" },
  ...{ sync_pauses: "stays", webhook_deliveries: "stays", usage_daily_stats: "stays" },
} as const;

/** A row or more in every table that can hold one of this app. */
async function fill(app: AppRow, seed: number): Promise<string[]> {
  const make = createFactories({ now: new Date(), seed });
  const [own, shared] = [make.githubUser(), make.githubUser({ githubUserId: 77, login: "both" })];
  const contributor = make.githubUser();
  const run = make.syncRun();
  const items = [
    make.activityItem(app, { authorId: own.githubUserId }),
    make.activityItem(app, { authorId: shared.githubUserId, state: "merged" }),
  ] as const;
  const usage = { appId: app.id, event: "sync_completed", fields: { trigger: "manual" } } as const;
  await writeRows(db, async (tx) => {
    await insertRows(tx, grantedRepositories, [make.grantedRepository(app)]);
    await insertRows(tx, schema.syncRuns, [run]);
    await insertRows(tx, schema.syncRunItems, [make.syncRunItem(run, app)]);
    await tx.insert(githubUsers).values([own, shared, contributor]).onConflictDoNothing();
    await insertRows(tx, schema.appContributors, [
      make.appContributor(app, own),
      make.appContributor(app, shared, { rank: 2 }),
      make.appContributor(app, contributor, { rank: 3 }),
    ]);
    await insertRows(tx, activityItems, items);
    await insertRows(tx, schema.inboxDismissals, [make.inboxDismissal(items[0])]);
    await insertRows(tx, schema.repoDocuments, [make.repoDocument(app)]);
    await insertRows(tx, schema.milestones, [make.milestone(app)]);
    await insertRows(tx, schema.releases, [make.release(app)]);
    await insertRows(tx, schema.packages, [make.package(app)]);
    await insertRows(tx, schema.metricSnapshots, [make.metricSnapshot(app)]);
    await insertRows(tx, schema.starHistoryDays, [make.starHistoryDay(app)]);
    await insertRows(tx, schema.starBackfills, [make.starBackfill(app)]);
    await insertRows(tx, schema.httpValidators, [{ appId: app.id, resource: "issues", etag: "e" }]);
    await insertRows(tx, schema.usageEvents, [make.usageEvent(usage)]);
  });
  return [own.login, contributor.login];
}
/** Both apps with rows everywhere, the first one hidden. Gives the people that only one app knows. */
async function fillBoth() {
  await world.setApp({ name: "marker-first", description: "marker-first" });
  await hidden();
  const people = [await fill(await world.row(), 11), await fill(await world.row(1), 12)] as const;
  return { first: await world.row(), people };
}

describe("a purge", () => {
  test("only the ID stays", async () => {
    const { first, people } = await fillBoth();
    const before = await contents();
    expect(Object.keys(before).toSorted()).toEqual(Object.keys(DECISIONS).toSorted());
    const items = present(before.activity_items).filter(({ app_id }) => app_id === first.id);
    const ids = [first.id, first.githubRepoId, ...items.map(({ id }) => id)];
    const isOfFirst = (row: Record<string, unknown>) =>
      JSON.stringify(row).includes("marker-first") ||
      Object.values(row).some((value) => ids.includes(value)) ||
      people[0].includes(String(row.login));

    await accept(await purge());
    await runLater();

    const after = await contents();
    for (const [table, decision] of Object.entries(DECISIONS)) {
      const [all, now] = [present(before[table]), present(after[table])];
      const others = all.filter((row) => !isOfFirst(row));
      if (decision === "stays") expect(all.filter(isOfFirst), table).toEqual([]);
      else if (table !== "excluded_repositories") {
        // Otherwise the test would show nothing for this table.
        expect(others.length, table).toBeGreaterThan(0);
        expect(others.length, table).toBeLessThan(all.length);
      }
      if (decision === "loses the ID") {
        const without = all.map((row) => (isOfFirst(row) ? { ...row, app_id: null } : row));
        expect(new Set(now.map((r) => JSON.stringify(r)))).toEqual(
          new Set(without.map((r) => JSON.stringify(r))),
        );
      } else if (decision === "gets the ID") {
        expect(now).toEqual([{ github_repo_id: first.githubRepoId }]);
      } else expect(now, table).toEqual(others);
    }
  });

  test("every column that can hold an app has a decision that lets nothing stay", async () => {
    const { rows } = await world.owner.execute<{ name: string }>(sql`
      with recursive child as (
        select 'apps'::regclass::oid as id
        union
        select f.conrelid from pg_constraint f join child on f.confrelid = child.id
        where f.contype = 'f'
      )
      select relname as name from child join pg_class on oid = child.id
      union
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name in ('app_id', 'item_id', 'github_repo_id', 'full_name')`);
    const decided = Object.entries(DECISIONS).filter(
      ([name, decision]) => decision !== "stays" && name !== "github_users",
    );
    expect(rows.map(({ name }) => name).toSorted()).toEqual(decided.map(([n]) => n).toSorted());
  });

  test("every reference to a person is one that the clean-up looks for", async () => {
    const { rows } = await world.owner.execute<{ name: string }>(sql`
      select conrelid::regclass::text as name from pg_constraint
      where contype = 'f' and confrelid = 'github_users'::regclass order by 1`);
    expect(rows.map(({ name }) => name)).toEqual(["activity_items", "app_contributors"]);
  });

  test("an app that a real sync has filled leaves no row and no name", async () => {
    world.content({ items: [{ title: "marker-title", author: PERSON }], commits: 3 });
    await world.run();
    await hidden();
    const { id, name } = await world.row();
    expect(await logins()).toEqual([PERSON]);

    await accept(await purge());
    await runLater();

    const text = JSON.stringify(await contents());
    for (const trace of [id, `${name}"`, "marker-title", PERSON]) expect(text).not.toContain(trace);
    expect(await excluded()).toEqual([world.repositoryOf()]);
    expect(await appIds()).toEqual([world.appIdOf(1)]);
  });

  test("jobs that are left hold only the internal app ID", async () => {
    const { first } = await fillBoth();
    await queue(await webJobs(db), db, first.id, "webhook");
    await accept(await purge());
    expect((await jobRows(world.owner, SHARED)).map(({ data }) => data)).toEqual([
      { appId: first.id },
    ]);
    for (const trace of ["marker-first", String(first.githubRepoId)]) {
      expect(await tablesWith(world.owner, trace)).toEqual([]);
    }
    world.requests();
    await world.run(SHARED);
    expect(world.requests()).toEqual([]);
    expect(await appIds()).toEqual([world.appIdOf(1)]);
  });

  test("a purge records one security event with the internal ID only", async () => {
    await fillBoth();
    await accept(await purge());
    await runLater();
    // The browser repeats the request if it got no answer (R-009).
    await refuse(await purge(), 404, "not_found");
    expect(events).toEqual([succeeded()]);
    expect(JSON.stringify(lines)).not.toContain("marker-first");
    expect(JSON.stringify(lines)).not.toContain(String(world.repositoryOf()));
  });

  test("an exclusion that is there already is no error", async () => {
    await hidden();
    await world.owner.insert(excludedRepositories).values({ githubRepoId: world.repositoryOf() });
    await accept(await purge());
    expect(await excluded()).toEqual([world.repositoryOf()]);
  });

  test("p95 under 500 ms with 200 apps", async () => {
    const database = await postgres.createDatabase();
    const { apps: all } = await loadFixture(database.app, { now: new Date() });
    await useDatabase(database.app);
    // Among them the app with a quarter of all issues and pull requests.
    const purged = all.slice(0, 40).map(({ id }) => id);
    await database.owner.update(apps).set({ visibility: "hidden", hiddenAt: new Date() });
    const times: number[] = [];
    for (const appId of purged) {
      const start = performance.now();
      await accept(await purge(appId));
      times.push(performance.now() - start);
      await runLater();
    }
    expect(await db.$count(apps)).toBe(all.length - purged.length);
    const p95 = present(times.toSorted((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]);
    process.stdout.write(
      `p95 of a purge: ${Math.round(p95)} ms, longest ${Math.round(Math.max(...times))} ms.\n`,
    );
    expect(p95).toBeLessThan(500);
  });
});

describe("the people of a purged app", () => {
  /** An app whose only issue is of this person, and which is purged. The clean-up has not run yet. */
  async function purgeAppOf(author: string): Promise<void> {
    world.content({ items: [{ title: "Bug", author }] });
    await world.run();
    await hidden();
    await accept(await purge());
    expect(await logins()).toEqual([author]);
  }
  const alter = (statement: string) => world.owner.execute(sql.raw(statement));
  const cleanUps = () => {
    const query = vi.spyOn(Client.prototype, "query");
    return () =>
      query.mock.calls.filter(([given]) => {
        const text = typeof given === "string" ? given : (given as { text?: string }).text;
        return text?.startsWith('delete from "github_users"');
      }).length;
  };

  test("a failed clean-up of people still gives 204", async () => {
    await purgeAppOf(PERSON);
    await alter("revoke delete on github_users from devboard_app");
    const count = cleanUps();
    const before = lines.length;
    await runLater();
    expect(count()).toBe(5);
    expect(lines.slice(before)).toEqual([
      expect.objectContaining({ level: "error", reason: "SQLSTATE 42501" }),
    ]);
    expect(lines.at(-1)).not.toHaveProperty("err");
    expect(JSON.stringify(lines)).not.toContain(PERSON);
    expect(events).toEqual([succeeded()]);
    expect(await appIds()).toEqual([world.appIdOf(1)]);
  });

  test("the clean-up is repeated until it succeeds", async () => {
    await purgeAppOf(PERSON);
    // A sequence keeps its number when a transaction is undone.
    await alter(`create sequence tries;
      grant usage on sequence tries to devboard_app;
      create function refuse() returns trigger language plpgsql as $$ begin
        if nextval('tries') < 3 then raise foreign_key_violation; end if; return old; end $$;
      create trigger refuse before delete on github_users for each row execute function refuse()`);
    const count = cleanUps();
    const before = lines.length;
    await runLater();
    expect(count()).toBe(3);
    expect(await logins()).toEqual([]);
    expect(lines.slice(before)).toEqual([]);
  });

  test("a person that a sync of another app is about to need stays", async () => {
    await purgeAppOf(PERSON);
    world.content({ items: [{ title: "Other", author: PERSON }] }, 1);
    const syncing = await whileClosed(activityItems, async (barrier) => {
      const running = track(world.run(SCHEDULED, { index: 1 }));
      await waitBehind(world.owner, barrier, running, "store its people");
      await runLater();
      return running;
    });
    expect(await syncing.settled).toMatchObject({ status: "fulfilled" });
    expect(await logins()).toEqual([PERSON]);
    expect(await world.items()).toMatchObject([{ appId: world.appIdOf(1) }]);
  });
});

/** Keeps every write to this table waiting while `act` runs. Locks on its rows are given. */
function whileClosed<T>(table: PgTable, act: (barrier: number) => Promise<T>): Promise<T> {
  return world.owner.transaction(async (transaction) => {
    await transaction.execute(sql`lock table ${table} in share mode`);
    return act(await backendOf(transaction));
  });
}

describe("at the same time", () => {
  /** Holds `first` at its write to `table`, and starts `second`, which has to wait for it. */
  async function inOrder<A, B>(table: PgTable, first: () => Promise<A>, second: () => Promise<B>) {
    const name = getTableConfig(table).name;
    const both = await whileClosed(table, async (barrier): Promise<[Tracked<A>, Tracked<B>]> => {
      const one = track(first());
      const holder = await waitBehind(world.owner, barrier, one, `write to ${name}`);
      const two = track(second());
      await waitBehind(world.owner, holder, two, "wait for the first");
      return [one, two];
    });
    const [one, two] = await Promise.all([both[0].settled, both[1].settled]);
    if (one.status === "rejected") throw one.reason;
    if (two.status === "rejected") throw two.reason;
    return [one.value, two.value] as const;
  }
  const nothingLeft = async (count = 1) => {
    expect(await appIds()).toEqual([world.appIdOf(1)]);
    expect(await excluded()).toEqual([world.repositoryOf()]);
    expect(await world.owner.$count(activityItems)).toBe(0);
    expect(events.filter(({ action }) => action === "purge")).toHaveLength(count);
  };
  const hideAndPurge = async () => {
    await change("hidden");
    return purge();
  };
  /** A sync that has read everything, stores nothing yet, and whose app was hidden meanwhile. */
  async function heldSync(): Promise<() => Promise<void>> {
    world.content({ items: [{ title: "Bug", author: PERSON }], commits: 3 });
    const [reached, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const act = async () => {
      await change("hidden");
      reached.resolve();
      await goOn.promise;
    };
    const gateway = world.interruptedAt(RELEASES, act);
    const running = world.run(SCHEDULED, { gateway });
    await Promise.race([reached.promise, running]);
    return () => {
      goOn.resolve();
      return running;
    };
  }

  test("a sync that ends after the purge writes nothing", async () => {
    world.content({ items: [{ title: "Bug", author: PERSON }] });
    const act = async () => {
      await change("hidden");
      await accept(await purge());
    };
    await world.run(SCHEDULED, { gateway: world.interruptedAt(RELEASES, act) });
    await nothingLeft();
    expect(await world.owner.$count(schema.syncRunItems)).toBe(0);
    expect(await world.events()).toEqual([]);
  });

  test("a sync that has its app first stores, and the purge then deletes it", async () => {
    world.content({ items: [{ title: "Bug", author: PERSON }], commits: 3 });
    const [, answer] = await inOrder(activityItems, () => world.run(), hideAndPurge);
    await accept(answer);
    await runLater();
    await nothingLeft();
    expect(await logins()).toEqual([]);
  });

  test("a sync that wants to store during the purge waits, and writes nothing", async () => {
    const goOn = await heldSync();
    const [answer] = await inOrder(apps, () => purge(), goOn);
    await accept(answer);
    await nothingLeft();
    expect(await world.owner.$count(schema.syncRunItems)).toBe(0);
  });

  test("a purge waits for a sync that ends its items, which then deletes them", async () => {
    const goOn = await heldSync();
    const [, answer] = await inOrder(schema.syncRunItems, goOn, () => purge());
    await accept(answer);
    await nothingLeft();
  });

  test("a sync that ends its items waits for a purge that deletes them", async () => {
    const goOn = await heldSync();
    const [answer] = await inOrder(schema.syncRunItems, () => purge(), goOn);
    await accept(answer);
    await nothingLeft();
  });

  test("the second of two purges finds no app", async () => {
    await hidden();
    const [first, second] = await inOrder(apps, () => purge(), () => purge()); // prettier-ignore
    await accept(first);
    await refuse(second, 404, "not_found");
    await nothingLeft();
  });

  test("a purge that waits for an unhide is refused", async () => {
    await hidden();
    await webJobs(db);
    const [, answer] = await inOrder(apps, () => change("visible"), () => purge()); // prettier-ignore
    await refuse(answer, 409, "app_visible");
    expect(await excluded()).toEqual([]);
    expect(events).toEqual([]);
  });

  test("a hide or an unhide that waits for a purge finds no app", async () => {
    await hidden();
    await webJobs(db);
    const [first, second] = await inOrder(apps, () => purge(), () => change("visible")); // prettier-ignore
    await accept(first);
    expect(second.status).toBe(404);
    expect(await jobRows(world.owner, SHARED)).toEqual([]);
    await nothingLeft();
  });

  const newInterval = () =>
    writeWithLock(db, { ...LOCK, lock: "no key update" }, (tx) =>
      changeSyncInterval(tx, { minutes: 5 }),
    );
  test("a change of the interval and a purge come one after the other", async () => {
    await hidden();
    const [answer, written] = await inOrder(apps, () => purge(), newInterval);
    await accept(answer);
    expect(written).toMatchObject({ outcome: "written" });
    await nothingLeft();
  });
  test("so do a purge and a change of the interval", async () => {
    await hidden();
    // Later than a period, so that the change moves both apps.
    for (const index of [0, 1]) await world.setApp({ nextSyncAt: ago(-HOUR) }, index);
    const [, answer] = await inOrder(apps, newInterval, () => purge());
    await accept(answer);
    await nothingLeft();
  });

  const recordFailure = async () => {
    const start = present(await readSyncStart(db, world.appIdOf()));
    const end = { kind: "failed", isAppFailure: true, code: "github_error" } as const;
    return () => createResultWriter(lockApp).recordResult(db, start, end);
  };
  test("the result of a sync that waits for a purge is discarded", async () => {
    const record = await recordFailure();
    await hidden();
    const [answer, outcome] = await inOrder(apps, () => purge(), record);
    await accept(answer);
    expect(outcome).toEqual({ outcome: "discarded", reason: "app_gone" });
    await nothingLeft();
  });
  test("a result that has its app first is stored, and the purge then deletes it", async () => {
    const [outcome, answer] = await inOrder(apps, await recordFailure(), hideAndPurge);
    expect(outcome).toEqual({ outcome: "stored" });
    await accept(answer);
    await nothingLeft();
  });

  test("a purge, a tick, a refresh, an interval, an unhide and another purge all end", async () => {
    await hidden();
    await webJobs(db);
    const work = await whileClosed(apps, async (barrier) => {
      const purging = track(purge());
      const purger = await waitBehind(world.owner, barrier, purging, "hold the purge open");
      const refreshAll = () =>
        writeWithLock(db, LOCK, (tx) =>
          startSyncRun(tx, { kind: "refresh_all", appIds: "visible" }),
        );
      const behind = [track(newInterval()), track(purge()), track(change("visible"))];
      for (const one of behind) await waitBehind(world.owner, purger, one, "wait for the purge");
      return [purging, ...behind, track(runTick()), track(refreshAll())];
    });
    for (const { settled } of work) expect(await settled).toMatchObject({ status: "fulfilled" });
    await nothingLeft();
  });

  test("a reconcile that waits for a purge finds the exclusion", async () => {
    await hidden();
    const readExclusions = () =>
      writeWithLock(db, { ...LOCK, lock: "no key update" }, (tx) =>
        tx.select().from(excludedRepositories),
      );
    const [answer, found] = await inOrder(apps, () => purge(), readExclusions);
    await accept(answer);
    expect(found).toEqual({
      outcome: "written",
      value: [{ githubRepoId: world.repositoryOf() }],
    });
  });

  test("a refresh whose app is purged ends with the next tick", async () => {
    const start = () =>
      writeWithLock(db, LOCK, (tx) =>
        startSyncRun(tx, { kind: "refresh_app", appIds: [world.appIdOf()] }),
      );
    const [, answer] = await inOrder(schema.syncRuns, start, hideAndPurge);
    await accept(answer);
    await nothingLeft();
    await runTick();
    expect(await db.select().from(schema.syncRuns)).toMatchObject([
      { status: "completed", total: 0 },
    ]);
    expect(await jobRows(world.owner, SHARED)).toEqual([]);
  });

  test("a purge that waits for a deletion writes no exclusion", async () => {
    await hidden();
    const race = await deletionFirst(world.database, () => purge());
    const answer = race.writer.status === "fulfilled" ? race.writer.value : undefined;
    await refuse(present(answer), 401, "unauthenticated");
    expect(race.tablesWithRows).toEqual([]);
    expect(events).toEqual([]);
  });

  test("a purge that has the lock first leaves nothing after a deletion", async () => {
    await hidden();
    const race = await writerFirst(world.database, apps, () => purge());
    expect(race.writer).toMatchObject({ status: "fulfilled", value: { status: 204 } });
    expect(race.tablesWithRows).toEqual([]);
  });

  test("a purge that waits while every session is ended deletes nothing", async () => {
    await hidden();
    const waiting = await deleteWithLock(db, async (tx) => {
      const running = track(purge());
      await waitBehind(world.owner, await backendOf(tx), running, "wait for the sign-out");
      await tx.delete(schema.sessions);
      return running;
    });
    const end = await waiting.settled;
    await refuse(present(end.status === "fulfilled" ? end.value : null), 401, "unauthenticated");
    expect(await appIds()).toHaveLength(2);
    expect(await excluded()).toEqual([]);
  });
});

describe("a purge that fails", () => {
  const refuseDeletion = () => world.owner.execute(sql`revoke delete on apps from devboard_app`);

  test("an error before the commit gives rolled_back and keeps all rows", async () => {
    await fillBoth();
    const before = await contents();
    await refuseDeletion();
    await refuse(await purge(), 503, "rolled_back");
    expect(await contents()).toEqual(before);
    expect(events).toEqual([failed()]);
    expect(later).toEqual([]);
    expect(JSON.stringify(lines)).not.toMatch(/marker-first|delete from/);
  });

  test("a connection that is lost before the commit gives rolled_back", async () => {
    await hidden();
    const waiting = await whileClosed(apps, async (barrier) => {
      const running = track(purge());
      const pid = await waitBehind(world.owner, barrier, running, "delete the app");
      await postgres.asSuperuser(`select pg_terminate_backend(${pid})`);
      await running.settled;
      return running;
    });
    const end = await waiting.settled;
    await refuse(present(end.status === "fulfilled" ? end.value : null), 503, "rolled_back");
    expect(await excluded()).toEqual([]);
  });

  /** The answer to the next COMMIT gets lost. PostgreSQL has done it, or has never seen it. */
  function loseCommit({ isDone }: { isDone: boolean }): void {
    const prototype = Client.prototype as { query: (this: Client, ...given: unknown[]) => unknown };
    const { query } = prototype;
    const spy = vi.spyOn(prototype, "query");
    spy.mockImplementation(async function (this: Client, ...given: unknown[]) {
      const [first] = given as [string | { text?: string }];
      const text = typeof first === "string" ? first : first.text;
      if (text !== "commit") return query.apply(this, given);
      spy.mockRestore();
      await query.call(this, isDone ? "commit" : "rollback");
      throw Object.assign(new Error("Connection terminated"), { code: "ECONNRESET" });
    });
  }
  test("a lost commit answer gives result_unknown, and the people still go", async () => {
    await fill(await world.row(), 11);
    await hidden();
    loseCommit({ isDone: true });
    await refuse(await purge(), 503, "result_unknown");
    expect(events).toEqual([failed()]);
    await runLater();
    expect(await logins()).toEqual([]);
    // The same request again shows what has happened.
    await refuse(await purge(), 404, "not_found");
    expect(await appIds()).toEqual([world.appIdOf(1)]);
  });
  test("also if nothing was committed, and the repeat then purges", async () => {
    await hidden();
    loseCommit({ isDone: false });
    await refuse(await purge(), 503, "result_unknown");
    expect(await appIds()).toHaveLength(2);
    await accept(await purge());
  });

  test("the transaction ends after 5 seconds, although each statement is short enough", async () => {
    await hidden();
    let limit = 0;
    const checkOwner = async (tx: Pick<Database, "execute">) => {
      const { rows } = await tx.execute<{ limit: number }>(
        sql`select setting::int as limit from pg_settings where name = 'transaction_timeout'`,
      );
      limit = present(rows[0]).limit;
      for (let part = 0; part < 2; part++) await tx.execute(sql`select pg_sleep(4)`);
    };
    const request = { appId: world.appIdOf(), requestId: NO_ID };
    // It ends before the app was read, so it cannot say what an earlier request did.
    await expect(purgeApp(request, { db, checkOwner })).rejects.toMatchObject({
      code: "result_unknown",
    });
    expect(limit).toBeGreaterThan(0);
    expect(limit).toBeLessThanOrEqual(5_000);
    expect(await appIds()).toHaveLength(2);
  });
});

describe("what is refused", () => {
  test("a visible app gives 409", async () => {
    await refuse(await purge(), 409, "app_visible");
    expect(await appIds()).toHaveLength(2);
    expect(await excluded()).toEqual([]);
    expect(later).toEqual([]);
    expect(events).toEqual([]);
  });

  test.each([NO_ID, "one", "1' or '1'='1"])("an unknown ID gives 404: %s", async (appId) => {
    await refuse(await purge(appId), 404, "not_found");
    expect(await appIds()).toHaveLength(2);
    expect(events).toEqual([]);
  });

  test("a request without the session of the owner, or from another site", async () => {
    await hidden();
    const anonymous = { "Sec-Fetch-Site": "same-origin", ...newClient() };
    await refuse(await purge(undefined, anonymous), 401, "unauthenticated");
    const foreign = { ...headers(), "Sec-Fetch-Site": "cross-site" };
    await refuse(await purge(undefined, foreign), 403, "csrf_rejected");
    expect(await appIds()).toHaveLength(2);
  });

  test("the sixth request of a minute", async () => {
    const sent = headers();
    for (let n = 0; n < 5; n++) await refuse(await purge(NO_ID, sent), 404, "not_found");
    await refuse(await purge(NO_ID, sent), 429, "rate_limited");
  });
});

describe("deleteAppData, as a reconcile uses it after access was revoked", () => {
  const revoke = (appId: string) =>
    writeWithLock(db, { ...LOCK, lock: "no key update" }, (tx) => deleteAppData(tx, { appId }));

  test("deletes a visible app too, and writes no exclusion, so a new grant imports it", async () => {
    const [first, second] = [world.appIdOf(), world.appIdOf(1)];
    await fill(await world.row(), 11);
    await fill(await world.row(1), 12);
    expect(await revoke(first)).toEqual({ outcome: "written", value: true });
    expect(await revoke(first)).toEqual({ outcome: "written", value: false });
    expect(await appIds()).toEqual([second]);
    expect(await excluded()).toEqual([]);
    const left = await db.select().from(grantedRepositories);
    expect(left.map(({ githubRepoId }) => githubRepoId)).toEqual([world.repositoryOf(1)]);
    const row = { id: first, githubRepoId: world.repositoryOf() };
    expect(await insertApp(world.database, row)).toBe(first);
    const again = and(eq(activityItems.appId, first));
    expect(await db.$count(activityItems, again)).toBe(0);
  });

  test("needs the lock of a reconcile", () => {
    const _check = () =>
      writeWithLock(db, LOCK, (tx) =>
        // @ts-expect-error a shared lock does not keep an import away
        deleteAppData(tx, { appId: NO_ID }),
      );
    expect(_check).toBeTypeOf("function");
  });
});
