import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET } from "@/app/api/v1/inbox-items/route";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { isInInbox } from "@/features/inbox/domain/waiting";
import { readInbox } from "@/features/inbox/infrastructure/list";
import type { Database } from "@/platform/db";
import type * as DatabaseModule from "@/platform/db";
import { signInWithLock } from "@/platform/db/instance-lock";
import * as schema from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { createFactories, type AppRow, type ItemRow } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { expectContractResponse } from "@/tests/helpers/contract";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { APP_URL, newClient, OWNER, OWNER_ID, stubWebSettings } from "./support/web";

/* `GET /api/v1/inbox-items` (R-027, R-028) with a real database. */

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));

type InboxItem = components["schemas"]["InboxItem"];
interface Page {
  readonly data: InboxItem[];
  readonly meta: { serverTime: string; nextCursor: string | null; total: number };
}
type UserRow = typeof schema.githubUsers.$inferInsert;
type DismissalRow = typeof schema.inboxDismissals.$inferInsert;

const PATH = "/api/v1/inbox-items";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;
let cookie: string;
let now: Date;
let make: ReturnType<typeof createFactories>;
let app: AppRow;

/** The rules use the clock of the database, so every time of a test counts from it. */
const ago = (duration: number) => new Date(now.getTime() - duration);

beforeEach(async () => {
  stubWebSettings();
  database = await postgres.createDatabase();
  db = database.app;
  getWebDatabase.mockReturnValue(db);
  const [clock] = await db
    .select({ now: sql`now()`.mapWith(schema.apps.lastSyncedAt) })
    .from(schema.instanceState);
  now = clock?.now ?? new Date(Number.NaN);
  make = createFactories({ now });
  app = make.app();
  await signInOwner(db, make.ownerProfile({ githubUserId: OWNER_ID }));
  const token = await signInWithLock(db, (tx) => createSession(tx, OWNER));
  cookie = sessionCookie(token, APP_URL).split(";")[0] ?? "";
});

interface Rows {
  readonly apps?: readonly AppRow[];
  readonly users?: readonly UserRow[];
  readonly items?: readonly ItemRow[];
  readonly dismissals?: readonly DismissalRow[];
}
const store = ({ apps = [], users = [], items = [], dismissals = [] }: Rows) =>
  writeRows(db, async (tx) => {
    await insertRows(tx, schema.apps, apps);
    await insertRows(tx, schema.githubUsers, users);
    await insertRows(tx, schema.activityItems, items);
    await insertRows(tx, schema.inboxDismissals, dismissals);
  });
const change = (item: ItemRow, values: Partial<ItemRow>) =>
  writeRows(db, async (tx) => {
    await tx.update(schema.activityItems).set(values).where(eq(schema.activityItems.id, item.id));
  });

/** An item that waits for so long. */
const issue = (wait: number, values: Partial<ItemRow> = {}, of = app) =>
  make.activityItem(of, { openedAt: ago(wait), ...values });
const pull = (wait: number, values: Partial<ItemRow> = {}, of = app) =>
  issue(wait, { kind: "pull_request", ...values }, of);

const request = (query = "", headers: Record<string, string> = { Cookie: cookie }) =>
  GET(new Request(new URL(PATH + query, APP_URL), { headers: { ...newClient(), ...headers } }), {
    params: Promise.resolve({}),
  });
/** A cursor that anybody can write. */
const cursorOf = (time: number) =>
  Buffer.from(JSON.stringify([time, "00000000-0000-4000-8000-000000000000"])).toString("base64url");
async function open(query = ""): Promise<Page> {
  const answer = await request(query);
  const body = (await answer.clone().json()) as Page;
  await expectContractResponse(answer, { method: "GET", path: PATH, status: 200 });
  return body;
}
const numbersOf = ({ data }: Page) => data.map(({ number }) => number);
/** All pages, with something that happens after each of them. */
async function openAll(limit: number, between: (page: Page) => Promise<unknown> = async () => {}) {
  const seen: InboxItem[] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await open(`?limit=${limit}${cursor === null ? "" : `&cursor=${cursor}`}`);
    seen.push(...page.data);
    cursor = page.meta.nextCursor;
    await between(page);
  } while (cursor !== null);
  return seen;
}

describe("the list", () => {
  test("longest waiting first", async () => {
    const items = [issue(5 * HOUR), pull(10 * DAY), issue(3 * DAY)];
    await store({ apps: [app], items });
    const page = await open();
    expect(page.data.map(({ waitingSince }) => waitingSince)).toEqual(
      [10 * DAY, 3 * DAY, 5 * HOUR].map((wait) => ago(wait).toISOString()),
    );
    expect(page.meta).toMatchObject({ nextCursor: null, total: 3 });
    expect(Math.abs(Date.parse(page.meta.serverTime) - now.getTime())).toBeLessThan(60_000);
  });

  test("an item has all fields of the contract", async () => {
    const author = make.githubUser({
      login: "ada",
      avatarUrl: "https://avatars.githubusercontent.com/u/7?v=4",
    });
    const item = pull(8 * DAY, { authorId: author.githubUserId, isFirstTime: true });
    await store({ apps: [app], users: [author], items: [item] });
    expect((await open()).data).toEqual([
      {
        id: item.id,
        kind: "pull_request",
        number: item.number,
        title: item.title,
        url: item.url,
        app: { id: app.id, owner: app.ownerLogin, name: app.name },
        author: { login: "ada", avatarUrl: "https://avatars.githubusercontent.com/u/7?v=4" },
        isFirstTimeContributor: true,
        waitingSince: item.openedAt.toISOString(),
        isOverThreshold: true,
        isDismissed: false,
      },
    ]);
  });

  test("a pull request waits since it left draft", async () => {
    const ready = pull(20 * DAY, { readyAt: ago(HOUR) });
    const last = pull(19 * DAY, { readyAt: ago(HOUR / 2) });
    const older = issue(2 * HOUR);
    await store({ apps: [app], items: [last, ready, older] });
    const { data } = await open();
    const expected = [older.number, ready.number, last.number];
    expect(data.map(({ number }) => number)).toEqual(expected);
    // Page by page too, which shows by what the page is cut.
    expect((await openAll(1)).map(({ number }) => number)).toEqual(expected);
    expect(data[1]).toMatchObject({
      waitingSince: ago(HOUR).toISOString(),
      isOverThreshold: false,
    });
  });

  test("over 48 hours for an issue and over 7 days for a pull request", async () => {
    const items = [pull(7 * DAY + HOUR), pull(7 * DAY - HOUR), issue(49 * HOUR), issue(47 * HOUR)];
    await store({ apps: [app], items });
    expect((await open()).data.map((item) => item.isOverThreshold)).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  test("an account that was deleted, and a picture from another host", async () => {
    const author = make.githubUser({ avatarUrl: "https://elsewhere.example/a.png" });
    // The badge of an author who is gone since the last job.
    const ghost = issue(2 * DAY, { authorId: null, isFirstTime: true });
    const known = issue(DAY, { authorId: author.githubUserId, isFirstTime: null });
    await store({ apps: [app], users: [author], items: [ghost, known] });
    const { data } = await open();
    expect(data.map((item) => [item.author, item.isFirstTimeContributor])).toEqual([
      [null, false],
      [{ login: author.login, avatarUrl: null }, false],
    ]);
    expect((await open("?first=true")).data).toEqual([]);
  });

  test("a repository that was renamed shows its new name with the same items", async () => {
    const items = [issue(2 * DAY), issue(DAY)];
    await store({ apps: [app], items });
    const before = await open("?limit=1");
    await writeRows(db, async (tx) => {
      await tx.update(schema.apps).set({ ownerLogin: "new-owner", name: "new-name" });
    });
    const after = await open(`?cursor=${before.meta.nextCursor}`);
    expect(after.data).toMatchObject([
      { id: items[1]?.id, app: { id: app.id, owner: "new-owner", name: "new-name" } },
    ]);
  });
});

describe("what belongs in the inbox (R-027)", () => {
  test("the query says the same as the rules for every combination", async () => {
    const people = {
      person: make.githubUser(),
      bot: make.githubUser({ login: "renovate[bot]", isBot: true }),
      owner: make.githubUser({ githubUserId: OWNER_ID }),
    };
    const hidden = make.app({ visibility: "hidden" });
    const cases = [app, hidden].flatMap((of) =>
      [null, people.person, people.bot, people.owner].flatMap((author) =>
        (["open", "closed", "merged"] as const).flatMap((state) =>
          [false, true].flatMap((isDraft) =>
            [null, ago(HOUR)].map((firstOwnerResponseAt) => {
              const values = { state, isDraft, firstOwnerResponseAt };
              const row = pull(DAY, { ...values, authorId: author?.githubUserId ?? null }, of);
              const facts = {
                ...values,
                author: author && { id: author.githubUserId, isBot: author.isBot ?? false },
                isAppVisible: of === app,
              };
              return { row, isShown: isInInbox(facts, OWNER_ID) };
            }),
          ),
        ),
      ),
    );
    await store({
      apps: [app, hidden],
      users: Object.values(people),
      items: cases.map(({ row }) => row),
    });
    const expected = cases.filter(({ isShown }) => isShown).map(({ row }) => row.number);
    expect(expected).toHaveLength(2);
    const page = await open();
    expect(numbersOf(page).toSorted()).toEqual(expected.toSorted());
    expect(page.meta.total).toBe(expected.length);
  });

  test("hidden apps are left out", async () => {
    const hidden = make.app({ visibility: "hidden" });
    await store({ apps: [app, hidden], items: [issue(DAY), issue(2 * DAY, {}, hidden)] });
    const page = await open();
    expect(page.data.map((item) => item.app.id)).toEqual([app.id]);
    expect(page.meta.total).toBe(1);
    expect((await open(`?app=${hidden.id}`)).meta.total).toBe(0);
  });

  test("an answered item is gone after the sync", async () => {
    const [answered, other] = [issue(2 * DAY), issue(DAY)];
    await store({ apps: [app], items: [answered, other] });
    // What `storeWaitingState()` stores; its own test runs a real sync.
    await change(answered, { firstOwnerResponseAt: ago(HOUR) });
    expect(numbersOf(await open())).toEqual([other.number]);
  });

  test("an app that was never synced or was purged has nothing to show", async () => {
    const fresh = make.app({ lastSyncedAt: null });
    await store({ apps: [app, fresh], items: [issue(DAY)] });
    await writeRows(db, async (tx) => {
      await tx.delete(schema.apps).where(eq(schema.apps.id, app.id));
    });
    const { data, meta } = await open();
    expect([data, meta.total, meta.nextCursor]).toEqual([[], 0, null]);
  });
});

describe("the filters", () => {
  test("filters combine", async () => {
    const other = make.app();
    const author = make.githubUser();
    const by = { authorId: author.githubUserId };
    const match = pull(DAY, { ...by, isFirstTime: true });
    const items = [
      match,
      pull(2 * DAY, { ...by, isFirstTime: false }),
      pull(3 * DAY, { ...by, isFirstTime: null }),
      issue(4 * DAY, { ...by, isFirstTime: true }),
      pull(5 * DAY, { ...by, isFirstTime: true }, other),
    ];
    await store({ apps: [app, other], users: [author], items });
    const count = async (query: string) => (await open(query)).meta.total;
    expect(await count("")).toBe(5);
    expect(await count(`?app=${app.id}`)).toBe(4);
    expect(await count("?type=pull_request")).toBe(4);
    expect(await count("?type=issue")).toBe(1);
    expect(await count("?first=true")).toBe(3);
    expect(await count("?first=false")).toBe(5);
    const page = await open(`?app=${app.id}&type=pull_request&first=true`);
    expect([numbersOf(page), page.meta.total]).toEqual([[match.number], 1]);
  });

  test("an app that does not exist has no items", async () => {
    await store({ apps: [app], items: [issue(DAY)] });
    for (const id of ["00000000-0000-4000-8000-000000000000", "not-an-id", "%00", "%F0%9F%91%BB"]) {
      const { data, meta } = await open(`?app=${id}`);
      expect([data, meta.total]).toEqual([[], 0]);
    }
  });
});

describe("dismissed items (R-029)", () => {
  test("a dismissed item is left out until it has new activity", async () => {
    const [dismissed, other] = [issue(2 * DAY, { lastActivityAt: ago(DAY) }), issue(DAY)];
    const dismissals = [make.inboxDismissal(dismissed)];
    await store({ apps: [app], items: [dismissed, other], dismissals });
    const page = await open();
    expect([numbersOf(page), page.meta.total]).toEqual([[other.number], 1]);

    await change(dismissed, { lastActivityAt: ago(HOUR) });
    const { data } = await open();
    expect(data.map((item) => [item.number, item.isDismissed])).toEqual([
      [dismissed.number, false],
      [other.number, false],
    ]);
  });

  test("`dismissed` returns them too, in their place", async () => {
    const [first, second] = [issue(2 * DAY), issue(DAY)];
    const dismissals = [make.inboxDismissal(second)];
    await store({ apps: [app], items: [first, second], dismissals });
    const { data, meta } = await open("?dismissed=true");
    expect(data.map((item) => [item.number, item.isDismissed])).toEqual([
      [first.number, false],
      [second.number, true],
    ]);
    expect(meta.total).toBe(2);
  });
});

describe("the pages", () => {
  test("260 items over pages without gap or repeat", async () => {
    // Many begin to wait in the same second, as after an import.
    const items = Array.from({ length: 260 }, (_, index) => issue(DAY + (index % 7) * HOUR));
    await store({ apps: [app], items });
    const first = await open();
    expect([first.data.length, first.meta.total]).toEqual([50, 260]);
    expect((await open(`?cursor=${first.meta.nextCursor}`)).meta.total).toBe(260);
    const seen = await openAll(100);
    expect(new Set(seen.map(({ id }) => id)).size).toBe(260);
    expect(seen).toHaveLength(260);
    const times = seen.map(({ waitingSince }) => waitingSince);
    expect(times).toEqual(times.toSorted());
  });

  test("items that wait since the same time come once each, one by one", async () => {
    const items = Array.from({ length: 6 }, () => issue(DAY));
    const byId = items.toSorted((a, b) => ((a.id ?? "") < (b.id ?? "") ? -1 : 1));
    await store({ apps: [app], items: byId.toReversed() });
    await db.transaction(async (tx) => {
      // The index has this order by itself, and hides a query that forgets to ask for it.
      for (const scan of ["indexscan", "indexonlyscan", "bitmapscan"])
        await tx.execute(sql.raw(`set local enable_${scan} = off`));
      getWebDatabase.mockReturnValue(tx as unknown as Database);
      expect((await openAll(1)).map(({ id }) => id)).toEqual(byId.map(({ id }) => id));
    });
  });

  test("exactly one full page has no next one", async () => {
    await store({ apps: [app], items: [issue(DAY), issue(2 * DAY)] });
    expect((await open("?limit=2")).meta.nextCursor).toBeNull();
    expect((await open("?limit=1")).meta.nextCursor).not.toBeNull();
  });

  test("no item is lost or doubled when others arrive, are dismissed or are answered in between", async () => {
    const items = Array.from({ length: 12 }, (_, index) => issue((20 - index) * DAY));
    await store({ apps: [app], items });
    let step = 0;
    const seen = await openAll(4, async ({ data }) => {
      const last = items.find(({ id }) => id === data.at(-1)?.id);
      if (!last || step++ > 1) return;
      // The item that the cursor names is dismissed, one before it is answered, and an old one appears.
      const [before] = data;
      await store({ dismissals: [make.inboxDismissal(last)], items: [issue(30 * DAY)] });
      const answered = items.find(({ id }) => id === before?.id);
      if (answered) await change(answered, { firstOwnerResponseAt: ago(HOUR) });
    });
    expect(seen.map(({ id }) => id)).toEqual(items.map(({ id }) => id));
  });

  test("a new item at the end comes on the last page", async () => {
    await store({ apps: [app], items: [issue(3 * DAY), issue(2 * DAY)] });
    const late = issue(HOUR);
    let isStored = false;
    const seen = await openAll(1, async () => {
      if (!isStored) await store({ items: [late] });
      isStored = true;
    });
    expect(seen.map(({ number }) => number).at(-1)).toBe(late.number);
    expect(seen).toHaveLength(3);
  });
});

describe("the request", () => {
  test("a cursor with the first or the last time gives a page", async () => {
    await store({ apps: [app], items: [issue(DAY)] });
    expect((await open(`?cursor=${cursorOf(0)}`)).data).toHaveLength(1);
    expect((await open(`?cursor=${cursorOf(253_402_300_799_999)}`)).data).toEqual([]);
  });

  test.each([
    ["?limit=0", "limit"],
    ["?limit=101", "limit"],
    ["?limit=100000", "limit"],
    ["?type=commit", "type"],
    ["?first=yes", "first"],
    ["?dismissed=1", "dismissed"],
    [`?app=${"a".repeat(65)}`, "app"],
    ["?cursor=nonsense", "cursor"],
    [`?cursor=${Buffer.from('[1,"x"]').toString("base64url")}`, "cursor"],
    [`?cursor=${Buffer.from("[9e15,null]").toString("base64url")}`, "cursor"],
    // Times that the database does not have, or only in another form.
    ...[8.64e15, -8.64e15, Date.UTC(10_000, 0), -62_167_219_200_000, -1].map((time) => [
      `?cursor=${cursorOf(time)}`,
      "cursor",
    ]),
    ["?sort=title", "sort"],
  ])("%s is refused", async (query = "", field = "") => {
    const answer = await request(query);
    expect(await answer.clone().json()).toMatchObject({
      code: "validation_failed",
      errors: [{ field }],
    });
    await expectContractResponse(answer, { method: "GET", path: PATH, status: 422 });
  });

  test("nobody without a session gets an answer", async () => {
    await expectContractResponse(await request("", {}), { method: "GET", path: PATH, status: 401 });
  });

  test("fixed number of queries", async () => {
    const add = (count: number) => {
      const apps = Array.from({ length: count }, () => make.app());
      return store({ apps, items: apps.flatMap((of) => [issue(DAY, {}, of), pull(DAY, {}, of)]) });
    };
    const query = vi.spyOn(Client.prototype, "query");
    const countQueries = async () => {
      query.mockClear();
      const { meta } = await open("?limit=100");
      return { items: meta.total, queries: query.mock.calls.length };
    };
    await add(10);
    await open();
    const few = await countQueries();
    await add(190);
    const many = await countQueries();
    expect([few.items, many.items]).toEqual([20, 400]);
    expect(few.queries).toBeGreaterThan(0);
    expect(many.queries).toBe(few.queries);
  });
});

test.each([false, true])(
  "200 apps with 200,000 items: the first page and a far one are fast (analyzed: %s)",
  async (isAnalyzed) => {
    const apps = Array.from({ length: 200 }, (_, index) =>
      make.app({ visibility: index < 20 ? "hidden" : "visible" }),
    );
    const users = Array.from({ length: 2_000 }, (_, index) =>
      make.githubUser({ githubUserId: index + 1, isBot: (index + 1) % 35 === 0 }),
    );
    await store({ apps, users });
    // In each of the 180 visible apps 200 items are open: 28 are of bots, 10 are dismissed, and 1 is both.
    await database.owner.execute(sql`
      insert into activity_items (app_id, kind, number, title, state, opened_at, last_activity_at, url, author_id, is_first_time)
      select id, 'issue', n, 'Item ' || n, case when n % 5 = 0 then 'open' else 'closed' end,
        now() - n * interval '1 hour', now(), 'https://github.com/a/b/issues/' || n, n, n % 50 = 0
      from ${schema.apps}, generate_series(1, 1000) as n`);
    await database.owner.execute(sql`
      insert into inbox_dismissals (item_id, activity_marker)
      select id, now() from activity_items where number % 100 = 0`);
    if (isAnalyzed) await database.owner.execute(sql`analyze`);
    const timeOf = async (query: Parameters<typeof readInbox>[1]) => {
      const runs: number[] = [];
      for (let run = 0; run < 5; run++) {
        const start = performance.now();
        await readInbox(db, query);
        runs.push(performance.now() - start);
      }
      return runs.toSorted((a, b) => a - b)[2] ?? Number.NaN;
    };
    const all = { limit: 50, first: false, dismissed: false } as const;
    const { items, total } = await readInbox(db, all);
    expect([items.length, total]).toEqual([51, 180 * 163]);
    const far = { since: ago(10 * HOUR), id: "00000000-0000-4000-8000-000000000000" };
    const times = {
      first: await timeOf(all),
      far: await timeOf({ ...all, cursor: far }),
      oneApp: await timeOf({ ...all, app: apps[50]?.id }),
      badges: await timeOf({ ...all, first: true }),
    };
    // NR-004 allows 300 ms for the whole answer under load.
    for (const time of Object.values(times)) expect(time).toBeLessThan(300);
  },
);
