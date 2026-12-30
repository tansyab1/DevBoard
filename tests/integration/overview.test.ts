import { sql } from "drizzle-orm";
import { Client } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET } from "@/app/api/v1/apps/route";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import * as repoContent from "@/features/repo-content/application";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import type { Database } from "@/platform/db";
import type * as DatabaseModule from "@/platform/db";
import { signInWithLock } from "@/platform/db/instance-lock";
import * as schema from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { createFactories, type AppRow, type ItemRow } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { expectContractResponse } from "@/tests/helpers/contract";
import { setupPostgres } from "./support/postgres";
import { APP_URL, newClient, OWNER, OWNER_ID, stubWebSettings } from "./support/web";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
vi.mock("@/features/repo-content/application", { spy: true });

type App = components["schemas"]["App"];
type PauseRow = typeof schema.syncPauses.$inferInsert;
interface Page {
  readonly data: App[];
  readonly meta: { serverTime: string; nextCursor: string | null; total: number };
}

const PATH = "/api/v1/apps";
/** The ID of an app that does not exist. */
const NO_APP = "00000000-0000-4000-8000-000000000000";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const postgres = setupPostgres();
let db: Database;
let cookie: string;
let now: Date;
let make: ReturnType<typeof createFactories>;

/** The rules use the clock of the database, so every time of a test counts from it. */
const ago = (duration: number) => new Date(now.getTime() - duration);

beforeEach(async () => {
  stubWebSettings();
  db = (await postgres.createDatabase()).app;
  getWebDatabase.mockReturnValue(db);
  const [clock] = await db
    .select({ now: sql`now()`.mapWith(schema.apps.lastSyncedAt) })
    .from(schema.instanceState);
  now = clock?.now ?? new Date(Number.NaN);
  make = createFactories({ now });
  await signInOwner(db, make.ownerProfile({ githubUserId: OWNER_ID }));
  const token = await signInWithLock(db, (tx) => createSession(tx, OWNER));
  cookie = sessionCookie(token, APP_URL).split(";")[0] ?? "";
});

const request = (query = "", headers: Record<string, string> = { Cookie: cookie }) =>
  GET(new Request(new URL(PATH + query, APP_URL), { headers: { ...newClient(), ...headers } }), {
    params: Promise.resolve({}),
  });

async function open(query = ""): Promise<Page> {
  const answer = await request(query);
  const body = (await answer.clone().json()) as Page;
  await expectContractResponse(answer, { method: "GET", path: PATH, status: 200 });
  return body;
}
async function openOne(): Promise<App> {
  const { data } = await open();
  expect(data).toHaveLength(1);
  return data[0] as App;
}
async function expectRefusal(query: string, field: string) {
  const answer = await request(query);
  expect(await answer.clone().json()).toMatchObject({
    code: "validation_failed",
    errors: [{ field }],
  });
  await expectContractResponse(answer, { method: "GET", path: PATH, status: 422 });
}

const namesOf = ({ data }: Page) => data.map(({ name }) => name);
const freshnessOf = ({ data }: Page) =>
  Object.fromEntries(data.map(({ name, freshness }) => [name, freshness.state]));

const store = (apps: readonly AppRow[], items: readonly ItemRow[] = []) =>
  writeRows(db, async (tx) => {
    await insertRows(tx, schema.apps, apps);
    await insertRows(tx, schema.activityItems, items);
  });
const storeApp = async (values: Parameters<typeof make.app>[0] = {}): Promise<AppRow> => {
  const app = make.app(values);
  await store([app]);
  return app;
};
const storePauses = (...pauses: PauseRow[]) =>
  writeRows(db, (tx) => insertRows(tx, schema.syncPauses, pauses));

const pull = (app: AppRow, waited: number, values: Partial<ItemRow> = {}) =>
  make.activityItem(app, { kind: "pull_request", openedAt: ago(waited), ...values });
const issue = (app: AppRow, waited: number, values: Partial<ItemRow> = {}) =>
  make.activityItem(app, { kind: "issue", openedAt: ago(waited), ...values });

describe("the list", () => {
  test("same number of queries for 10 and 200 apps", async () => {
    const add = async (count: number) => {
      const apps = Array.from({ length: count }, () => make.app());
      await store(
        apps,
        apps.flatMap((app) => [pull(app, DAY), issue(app, DAY)]),
      );
    };
    const query = vi.spyOn(Client.prototype, "query");
    const countQueries = async () => {
      query.mockClear();
      const { data } = await open();
      return { apps: data.length, queries: query.mock.calls.length };
    };
    await add(10);
    await open();

    const few = await countQueries();
    await add(190);
    const many = await countQueries();

    expect([few.apps, many.apps]).toEqual([10, 200]);
    expect(few.queries).toBeGreaterThan(0);
    expect(many.queries).toBe(few.queries);
  });

  test("open issues without PRs", async () => {
    const app = make.app({ openIssues: 4 });
    await store([app], [issue(app, HOUR), ...[1, 2, 3].map((hours) => pull(app, hours * HOUR))]);

    expect(await openOne()).toMatchObject({
      openIssues: 4,
      unansweredIssues: 1,
      pullRequestsAwaitingReview: 3,
    });
  });

  test("hidden apps only with visibility=hidden", async () => {
    await store([make.app({ name: "shown" }), make.app({ name: "away", visibility: "hidden" })]);

    const [plain, visible, hidden] = [
      await open(),
      await open("?visibility=visible"),
      await open("?visibility=hidden"),
    ];

    expect([plain, visible, hidden].map(namesOf)).toEqual([["shown"], ["shown"], ["away"]]);
    expect([plain, hidden].map(({ meta }) => meta.total)).toEqual([1, 1]);
    expect(hidden.data[0]).toMatchObject({ visibility: "hidden" });
    await expectRefusal("?visibility=all", "visibility");
  });

  test("limit above 200 gives 422", async () => {
    for (const limit of ["201", "100000", "0", "ten"])
      await expectRefusal(`?limit=${limit}`, "limit");
    expect((await open("?limit=200")).data).toEqual([]);
  });

  test("no session gives 401", async () => {
    await expectContractResponse(await request("", {}), { method: "GET", path: PATH, status: 401 });
  });

  test("nothing shows after everything was deleted, not even an app that was left", async () => {
    await storeApp();
    await signInWithLock(db, (tx) =>
      tx.update(schema.instanceState).set({ status: "unconfigured" }),
    );

    expect(await open()).toMatchObject({ data: [], meta: { nextCursor: null, total: 0 } });
  });

  test("the time of the answer is that of the database, not of the process", async () => {
    await storeApp({ lastSyncedAt: ago(5 * MINUTE) });
    vi.useFakeTimers({ toFake: ["Date"], now: now.getTime() + HOUR });

    try {
      const { data, meta } = await open();

      const passed = new Date(meta.serverTime).getTime() - now.getTime();
      expect(passed).toBeGreaterThanOrEqual(0);
      expect(passed).toBeLessThan(20 * MINUTE);
      expect(data[0]?.freshness.state).toBe("fresh");
    } finally {
      vi.useRealTimers();
    }
  });

  test("a database without its instance_state row is an error, and no empty list", async () => {
    const damaged = { select: () => ({ from: () => ({ leftJoin: () => Promise.resolve([]) }) }) };

    await expect(readOverview(damaged as never, "visible")).rejects.toThrow("has no row");
  });
});

describe("the order", () => {
  test("a higher score goes first, and then the longer wait", async () => {
    const failing = { consecutiveFailures: 3, lastErrorCode: "timeout" } as const;
    const [a, b, c] = [
      make.app({ name: "a" }),
      make.app({ name: "b" }),
      make.app({ name: "c", ...failing }),
    ];
    await store(
      [a, b, c],
      [pull(a, 10 * DAY), issue(b, 3 * DAY), issue(b, 3 * DAY), pull(c, 2 * DAY)],
    );

    const page = await open();

    expect(namesOf(page)).toEqual(["b", "a", "c"]);
    expect(page.data.map(({ attention }) => attention)).toEqual([
      {
        score: 6,
        needsAttention: true,
        reason: expect.stringMatching(/^Issue #\d+ has waited 3 days$/) as unknown,
        oldestWaitingSince: ago(3 * DAY).toISOString(),
      },
      {
        score: 5,
        needsAttention: true,
        reason: expect.stringMatching(/^PR #\d+ has waited 10 days$/) as unknown,
        oldestWaitingSince: ago(10 * DAY).toISOString(),
      },
      {
        score: 5,
        needsAttention: false,
        reason: null,
        oldestWaitingSince: ago(2 * DAY).toISOString(),
      },
    ]);
  });

  test("the later commit goes first, and then the name", async () => {
    await store([
      make.app({ name: "Zeta" }),
      make.app({ name: "unknown", lastCommitAt: null }),
      make.app({ name: "alpha" }),
      make.app({ name: "older", lastCommitAt: ago(DAY) }),
    ]);

    expect(namesOf(await open())).toEqual(["alpha", "Zeta", "older", "unknown"]);
  });

  test.each([1, 2, 3])("the pages of %i together are the whole list", async (limit) => {
    const waiting = make.app({ name: "waiting" });
    const known = ["c", "a", "b"].map((name) => make.app({ name }));
    const unknown = ["new-b", "new-a"].map((name) => make.app({ name, lastCommitAt: null }));
    await store([...unknown, ...known, waiting], [pull(waiting, HOUR)]);

    const names: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const page: Page = await open(`?limit=${limit}${cursor && `&cursor=${cursor}`}`);
      expect(page.meta.total).toBe(6);
      expect(page.data).toHaveLength(limit);
      names.push(...namesOf(page));
      cursor = page.meta.nextCursor;
    }

    expect(names).toEqual(["waiting", "a", "b", "c", "new-a", "new-b"]);
  });

  test("if the last app of a page is deleted, no other app is lost", async () => {
    await store(["a", "b", "c"].map((name) => make.app({ name })));
    const { nextCursor } = (await open("?limit=2")).meta;
    await writeRows(db, async (tx) => {
      await tx.delete(schema.apps).where(sql`${schema.apps.name} = 'b'`);
    });

    expect(namesOf(await open(`?cursor=${nextCursor}`))).toContain("c");
  });

  test("a cursor behind the last app gives an empty page", async () => {
    const app = await storeApp();
    const last = Buffer.from(JSON.stringify([0, null, null, app.id])).toString("base64url");

    expect(await open(`?cursor=${last}`)).toMatchObject({ data: [], meta: { nextCursor: null } });
  });

  test.each([
    ["no JSON", "abc"],
    ["other JSON", Buffer.from('{"id":1}').toString("base64url")],
    ["a time that does not exist", Buffer.from(`[1,9e15,null,"${NO_APP}"]`).toString("base64url")],
    ["too long", "a".repeat(513)],
  ])("a cursor with %s gives 422", async (_case, cursor) => {
    await expectRefusal(`?cursor=${cursor}`, "cursor");
  });
});

describe("one app", () => {
  test("only what the community waits for counts", async () => {
    const app = make.app();
    const [bot, owner, person] = [
      make.githubUser({ isBot: true }),
      make.githubUser({ githubUserId: OWNER_ID }),
      make.githubUser(),
    ];
    await writeRows(db, async (tx) => {
      await insertRows(tx, schema.apps, [app]);
      await insertRows(tx, schema.githubUsers, [bot, owner, person]);
      await insertRows(tx, schema.activityItems, [
        pull(app, 9 * DAY, { authorId: bot.githubUserId }),
        pull(app, 9 * DAY, { authorId: owner.githubUserId }),
        pull(app, 9 * DAY, { isDraft: true }),
        pull(app, 9 * DAY, { state: "merged" }),
        issue(app, 9 * DAY, { state: "closed" }),
        issue(app, 9 * DAY, { firstOwnerResponseAt: ago(DAY) }),
        pull(app, 9 * DAY, { authorId: person.githubUserId, readyAt: ago(DAY) }),
      ]);
    });

    expect(await openOne()).toMatchObject({
      pullRequestsAwaitingReview: 1,
      unansweredIssues: 0,
      attention: { score: 1, reason: null, oldestWaitingSince: ago(DAY).toISOString() },
    });
  });

  test("its facts, its newest release and its links", async () => {
    const app = make.app({
      name: "tool",
      description: "A tool",
      topics: ["cli"],
      homepageUrl: "https://tool.example/",
    });
    const older = make.release(app, { publishedAt: ago(3 * DAY) });
    const newest = make.release(app, { publishedAt: ago(2 * DAY) });
    const python = { registry: "pypi", name: "p".repeat(100), lookupStatus: "failed" } as const;
    await writeRows(db, async (tx) => {
      await insertRows(tx, schema.apps, [app]);
      await insertRows(tx, schema.releases, [newest, older]);
      await insertRows(tx, schema.packages, [
        make.package(app, { name: "@some/tool" }),
        make.package(app, python),
        make.package(app, { lookupStatus: "not_published" }),
        make.package(app, { lookupStatus: "pending" }),
      ]);
    });

    expect(await openOne()).toMatchObject({
      id: app.id,
      owner: app.ownerLogin,
      name: "tool",
      description: "A tool",
      topics: ["cli"],
      isPrivate: false,
      status: "released",
      statusSource: "derived",
      latestRelease: { tag: newest.tag, publishedAt: ago(2 * DAY).toISOString(), url: newest.url },
      lastCommitAt: now.toISOString(),
      links: [
        { type: "github", label: "Repository", url: `https://github.com/${app.ownerLogin}/tool` },
        { type: "homepage", label: "Live site", url: "https://tool.example/" },
        {
          type: "package",
          label: "@some/tool",
          url: "https://www.npmjs.com/package/@some/tool",
        },
        {
          type: "package",
          label: `${"p".repeat(79)}…`,
          url: `https://pypi.org/project/${python.name}/`,
        },
      ],
    });
  });

  test("each app has its own release, packages and stage", async () => {
    // Without its stage, each of the first two would have the status of the other.
    const idea = make.app({ name: "idea", commits: 9 });
    const building = make.app({ name: "building", commits: 1 });
    const released = make.app({ name: "released" });
    const stage = (app: AppRow, name: string) =>
      make.repoDocument(app, { path: "workflow/state.json", parsed: { current_stage: name } });
    const maintained = make.app({ name: "maintained" });
    await writeRows(db, async (tx) => {
      await insertRows(tx, schema.apps, [idea, building, released, maintained]);
      await insertRows(tx, schema.releases, [
        make.release(released, { tag: "v1", publishedAt: ago(2 * DAY) }),
        make.release(maintained, { tag: "v2", publishedAt: ago(40 * DAY) }),
      ]);
      await insertRows(tx, schema.packages, [
        make.package(idea, { name: "package-of-idea" }),
        make.package(released, { name: "package-of-released" }),
      ]);
      await insertRows(tx, schema.repoDocuments, [
        stage(idea, "design"),
        stage(building, "implementation"),
      ]);
    });

    const rows = (await open()).data.map(({ name, status, latestRelease, links }) => [
      name,
      status,
      latestRelease?.tag ?? null,
      links.filter(({ type }) => type === "package").map(({ label }) => label),
    ]);

    expect(rows).toEqual([
      ["building", "building", null, []],
      ["idea", "idea", null, ["package-of-idea"]],
      ["maintained", "maintained", "v2", []],
      ["released", "released", "v1", ["package-of-released"]],
    ]);
  });

  test("a private app has no link to a package but that of its own file", async () => {
    const app = make.app({ isPrivate: true });
    await writeRows(db, async (tx) => {
      await insertRows(tx, schema.apps, [app]);
      await insertRows(tx, schema.packages, [make.package(app)]);
    });

    expect((await openOne()).links.map(({ type }) => type)).toEqual(["github"]);

    // The owner has published this one, so it says nothing that is not public (R-012).
    const own = { type: "package", label: "own", url: "https://pypi.org/project/own/" } as const;
    vi.mocked(repoContent.readAppSettings).mockResolvedValueOnce(
      new Map([[app.id, { status: null, links: [own] }]]),
    );
    expect((await openOne()).links.slice(1)).toEqual([own]);
  });

  test("the stage of workflow/state.json decides the status", async () => {
    const app = make.app({ commits: 1 });
    const parsed = { current_stage: "implementation" };
    await writeRows(db, async (tx) => {
      await insertRows(tx, schema.apps, [app]);
      await insertRows(tx, schema.repoDocuments, [
        make.repoDocument(app),
        make.repoDocument(app, { path: "workflow/state.json", parsed }),
      ]);
    });

    expect(await openOne()).toMatchObject({ status: "building", statusSource: "derived" });
  });

  test("the status of .devboard.yml comes through its port", async () => {
    const app = await storeApp({
      homepageUrl: "https://old.example/",
      configStatus: "maintained",
    });
    const site = { type: "site", label: "Shop", url: "https://shop.example/" } as const;
    // The stored value alone changes nothing: only the port says what counts.
    vi.mocked(repoContent.readAppSettings).mockResolvedValueOnce(new Map());
    expect(await openOne()).toMatchObject({ status: "idea", statusSource: "derived" });
    vi.mocked(repoContent.readAppSettings).mockResolvedValueOnce(
      new Map([[app.id, { status: "archived", links: [site] }]]),
    );

    const configured = await openOne();

    expect(repoContent.readAppSettings).toHaveBeenLastCalledWith([app.id]);
    expect(configured).toMatchObject({ status: "archived", statusSource: "config" });
    expect(configured.links.slice(1)).toEqual([site]);
  });

  test("settings without a status leave the derived one", async () => {
    const app = await storeApp({ homepageUrl: "https://old.example/" });
    const docs = { type: "docs", label: "Manual", url: "https://docs.example/" } as const;
    vi.mocked(repoContent.readAppSettings).mockResolvedValueOnce(
      new Map([[app.id, { status: null, links: [docs] }]]),
    );

    const configured = await openOne();

    expect(configured).toMatchObject({ status: "idea", statusSource: "derived" });
    expect(configured.links.map(({ type }) => type)).toEqual(["github", "homepage", "docs"]);
  });
});

describe("the freshness", () => {
  test("fresh, stale, syncing and never synced", async () => {
    const apps = {
      fresh: make.app({ name: "fresh", lastSyncedAt: ago(20 * MINUTE) }),
      stale: make.app({ name: "stale", lastSyncedAt: ago(31 * MINUTE) }),
      never: make.app({ name: "never", lastSyncedAt: null, openIssues: null }),
      syncing: make.app({ name: "syncing", lastSyncedAt: null }),
      stopped: make.app({ name: "stopped" }),
      waiting: make.app({ name: "waiting" }),
    };
    const run = make.syncRun({ status: "running", finishedAt: null });
    const ended = make.syncRun({ status: "stopped" });
    await writeRows(db, async (tx) => {
      await insertRows(tx, schema.apps, Object.values(apps));
      await insertRows(tx, schema.syncRuns, [run, ended]);
      await insertRows(tx, schema.syncRunItems, [
        make.syncRunItem(run, apps.syncing, { status: "running", durationMs: null }),
        make.syncRunItem(run, apps.fresh),
        make.syncRunItem(ended, apps.stopped, { status: "running", durationMs: null }),
      ]);
    });

    const page = await open();

    expect(freshnessOf(page)).toEqual({
      fresh: "fresh",
      stale: "stale",
      never: "never",
      syncing: "syncing",
      stopped: "fresh",
      waiting: "fresh",
    });
    const never = page.data.find(({ name }) => name === "never");
    expect(never).toMatchObject({ openIssues: 0, freshness: { lastSyncedAt: null } });
  });

  test("an app in the sync error state is marked, one failed sync is not", async () => {
    await store([
      make.app({ name: "failing", consecutiveFailures: 3, lastErrorCode: "timeout" }),
      make.app({ name: "refused", consecutiveFailures: 1, lastErrorCode: "access_revoked" }),
      make.app({ name: "once", consecutiveFailures: 1, lastErrorCode: "timeout" }),
    ]);

    const { data } = await open();
    const marks = data.map(({ name, freshness, attention }) => [
      name,
      freshness.state,
      freshness.errorCode,
      attention.score,
    ]);

    expect(marks).toEqual([
      ["failing", "error", "timeout", 4],
      ["refused", "error", "access_revoked", 4],
      ["once", "fresh", null, 0],
    ]);
  });

  test("the error state stays while the next sync runs", async () => {
    const app = make.app({ consecutiveFailures: 3, lastErrorCode: "timeout" });
    const run = make.syncRun({ status: "running", finishedAt: null });
    await writeRows(db, async (tx) => {
      await insertRows(tx, schema.apps, [app]);
      await insertRows(tx, schema.syncRuns, [run]);
      await insertRows(tx, schema.syncRunItems, [
        make.syncRunItem(run, app, { status: "running", durationMs: null }),
      ]);
    });

    expect((await openOne()).freshness).toMatchObject({ state: "error", errorCode: "timeout" });
  });
});

describe("a partial outage", () => {
  const UNAVAILABLE = { state: "error", errorCode: "github_unavailable" };
  const outageOf = async (startedAt: Date, endedAt: Date | null = null) => {
    await storePauses({ kind: "outage_partial", startedAt, endedAt });
  };

  test("after 30 minutes of a partial outage every visible app is in the sync error state and has the 4 points for it, and at 29 minutes none is", async () => {
    const lastSyncedAt = ago(35 * MINUTE);
    await store([
      ...["a", "b", "c"].map((name) => make.app({ name, lastSyncedAt })),
      make.app({ name: "away", visibility: "hidden", lastSyncedAt }),
    ]);

    await outageOf(ago(29 * MINUTE));
    const before = await open();
    await writeRows(db, async (tx) => {
      await tx.update(schema.syncPauses).set({ startedAt: ago(30 * MINUTE) });
    });
    const after = await open();
    const hidden = await open("?visibility=hidden");

    expect(freshnessOf(before)).toEqual({ a: "stale", b: "stale", c: "stale" });
    expect(before.data.map(({ attention }) => attention.score)).toEqual([0, 0, 0]);
    expect(after.data).toHaveLength(3);
    for (const { freshness, attention } of after.data) {
      expect(freshness).toMatchObject(UNAVAILABLE);
      expect(attention.score).toBe(4);
    }
    expect(freshnessOf(hidden)).toEqual({ away: "stale" });
  });

  test("a newer and shorter pause does not hide the outage_partial row that reached 30 minutes", async () => {
    await storeApp({ lastSyncedAt: ago(3 * HOUR) });
    await outageOf(ago(2 * HOUR), ago(80 * MINUTE));
    await storePauses(
      { kind: "outage_partial", startedAt: ago(60 * MINUTE), endedAt: ago(50 * MINUTE) },
      { kind: "outage", startedAt: ago(45 * MINUTE), endedAt: ago(10 * MINUTE) },
      { kind: "rate_limit", startedAt: ago(5 * MINUTE), endedAt: null },
    );

    expect((await openOne()).freshness).toMatchObject(UNAVAILABLE);
  });

  test("the newest long outage counts, not an older one", async () => {
    await storeApp({ lastSyncedAt: ago(5 * HOUR) });
    await outageOf(ago(10 * HOUR), ago(9 * HOUR));
    await outageOf(ago(2 * HOUR), ago(HOUR));

    expect((await openOne()).freshness).toMatchObject(UNAVAILABLE);
  });

  test("another kind of pause is no partial outage", async () => {
    await storeApp({ lastSyncedAt: ago(3 * HOUR) });
    await storePauses({ kind: "outage", startedAt: ago(2 * HOUR), endedAt: null });

    expect((await openOne()).freshness).toMatchObject({ state: "stale", errorCode: null });
  });

  test("an app that was never synced is in the sync error state while a long partial outage lasts, and not after it", async () => {
    await storeApp({ lastSyncedAt: null });

    await outageOf(ago(31 * MINUTE));
    const during = await openOne();
    await writeRows(db, async (tx) => {
      await tx.update(schema.syncPauses).set({ endedAt: now });
    });
    const after = await openOne();

    expect(during).toMatchObject({ freshness: UNAVAILABLE, attention: { score: 4 } });
    expect(after).toMatchObject({
      freshness: { state: "never", errorCode: null },
      attention: { score: 0 },
    });
  });
});
