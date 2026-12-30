import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { Community } from "@/app/(owner)/apps/[owner]/[repo]/_slots/community";
import { readCommunity } from "@/features/app-detail/infrastructure/activity";
import { UNCOUNTED_CONTRIBUTORS } from "@/features/trends/domain/contributor-count";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import * as schema from "@/platform/db/schema";
import { type AppRow, createFactories, type ItemRow, type UserRow } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { setupPostgres } from "./support/postgres";

type IntlProps = ComponentProps<typeof IntlProvider>;

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));

const NOW = new Date("2026-12-23T06:00:00.000Z");
const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);
const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };

const postgres = setupPostgres();
let db: Database;
let owner: Database;
let make: ReturnType<typeof createFactories>;

beforeEach(async () => {
  const database = await postgres.createDatabase();
  [db, owner] = [database.app, database.owner];
  getWebDatabase.mockReturnValue(db);
  make = createFactories({ now: NOW });
  // Nothing can be written to an instance without an owner.
  await signInOwner(db, make.ownerProfile());
});

interface Stored {
  readonly items?: readonly ItemRow[];
  readonly people?: readonly UserRow[];
  readonly top?: readonly ReturnType<typeof make.appContributor>[];
}
const store = (app: AppRow, { items = [], people = [], top = [] }: Stored = {}) =>
  writeRows(db, async (tx) => {
    await insertRows(tx, schema.apps, [app]);
    if (people.length > 0) await insertRows(tx, schema.githubUsers, people);
    if (items.length > 0) await insertRows(tx, schema.activityItems, items);
    if (top.length > 0) await insertRows(tx, schema.appContributors, top);
  });
const synced = (values: Parameters<typeof make.app>[0] = {}) =>
  make.app({ lastSyncedAt: NOW, openIssues: 0, contributors: 0, ...values });
const read = async (app: AppRow) => {
  const found = await readCommunity(db, app.id);
  if (!found) throw new Error("The app is not there.");
  return found;
};
const numbersOf = (items: readonly { readonly number: number }[]) =>
  items.map(({ number }) => number);

describe("what is read for the tab", () => {
  test("7 open issues, 3 open pull requests and 23 contributors, whatever else is stored", async () => {
    const app = synced({ openIssues: 7, contributors: 23 });
    const other = synced();
    await store(other, {
      items: [91, 92].flatMap((number) => [
        make.activityItem(other, { kind: "pull_request", number }),
        make.activityItem(other, { number }),
      ]),
    });
    await store(app, {
      items: [
        ...[1, 2, 3].map((number) => make.activityItem(app, { kind: "pull_request", number })),
        make.activityItem(app, { kind: "pull_request", number: 4, state: "closed" }),
        make.activityItem(app, { kind: "pull_request", number: 5, state: "merged" }),
        ...[6, 7].map((number) => make.activityItem(app, { number })),
      ],
    });

    const found = await read(app);
    expect(found).toMatchObject({
      ...{ isSynced: true, openIssues: 7, openPullRequests: 3, contributors: 23 },
    });
    expect(numbersOf(found.issues)).toEqual([7, 6]);
    expect(numbersOf(found.pullRequests)).toEqual([5, 4, 3, 2, 1]);
  });

  test("the open pull requests are all counted, not only those of the list", async () => {
    const app = synced();
    const items = Array.from({ length: 14 }, (_, index) =>
      make.activityItem(app, { kind: "pull_request", number: index + 1, isDraft: index < 4 }),
    );
    await store(app, { items });
    const { openPullRequests, pullRequests } = await read(app);
    expect(openPullRequests).toBe(14);
    expect(pullRequests).toHaveLength(10);
  });

  test("each list has the 10 with the latest activity, open or not, the latest first", async () => {
    const app = synced();
    const items = (["issue", "pull_request"] as const).flatMap((kind, offset) =>
      Array.from({ length: 12 }, (_, index) =>
        make.activityItem(app, {
          kind,
          number: 100 * offset + index + 1,
          state: index % 2 === 0 ? "open" : "closed",
          // The oldest one has the latest activity.
          openedAt: ago(100 - index),
          lastActivityAt: ago(index),
        }),
      ),
    );
    await store(app, { items: items.toReversed() });

    const { issues, pullRequests } = await read(app);
    expect(numbersOf(issues)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(numbersOf(pullRequests)).toEqual(numbersOf(issues).map((number) => number + 100));
    expect(issues[1]).toMatchObject({ kind: "issue", state: "closed", openedAt: ago(99) });
  });

  test("two items of the same moment have one order: the higher number first", async () => {
    const app = synced();
    await store(app, { items: [3, 9, 5].map((number) => make.activityItem(app, { number })) });
    expect(numbersOf((await read(app)).issues)).toEqual([9, 5, 3]);
  });

  test("the author, and the badge only for a first-timer whose account is still there", async () => {
    const app = synced();
    const [mai, bot] = [
      make.githubUser({ login: "mai", avatarUrl: "https://avatars.githubusercontent.com/u/7" }),
      make.githubUser({ login: "robot[bot]", isBot: true }),
    ];
    const authorOf = ({ githubUserId: authorId }: UserRow) => ({ authorId });
    await store(app, {
      people: [mai, bot],
      items: [
        make.activityItem(app, { number: 4, ...authorOf(mai), isFirstTime: true }),
        make.activityItem(app, { number: 3, ...authorOf(bot), isFirstTime: false }),
        make.activityItem(app, { number: 2, ...authorOf(mai), isFirstTime: null }),
        make.activityItem(app, { number: 1, authorId: null, isFirstTime: true }),
      ],
    });
    const { issues } = await read(app);
    expect(
      issues.map(({ author, isFirstTimeContributor }) => [author, isFirstTimeContributor]),
    ).toEqual([
      [{ login: "mai", avatarUrl: "https://avatars.githubusercontent.com/u/7" }, true],
      [{ login: "robot[bot]", avatarUrl: null }, false],
      [{ login: "mai", avatarUrl: "https://avatars.githubusercontent.com/u/7" }, false],
      [null, false],
    ]);
  });

  test("the top contributors of this app, by their rank", async () => {
    const [app, other] = [synced({ contributors: 3 }), synced()];
    const people = ["third", "first", "second"].map((login) => make.githubUser({ login }));
    const [third, first, second] = people as [UserRow, UserRow, UserRow];
    await store(app, {
      people,
      top: [
        make.appContributor(app, third, { commits: 1, rank: 3 }),
        make.appContributor(app, first, { commits: 90, rank: 1 }),
        make.appContributor(app, second, { commits: 7, rank: 2 }),
      ],
    });
    await store(other, { top: [make.appContributor(other, third, { commits: 999, rank: 1 })] });
    expect((await read(app)).topContributors).toEqual([
      { login: "first", avatarUrl: null, contributions: 90 },
      { login: "second", avatarUrl: null, contributions: 7 },
      { login: "third", avatarUrl: null, contributions: 1 },
    ]);
  });

  test("an app without a sync has no numbers", async () => {
    const app = make.app({ lastSyncedAt: null, openIssues: null, contributors: null });
    await store(app);
    expect(await read(app)).toMatchObject({
      ...{ isSynced: false, openIssues: null, contributors: null },
    });
  });

  test("a hidden and a purged app give nothing", async () => {
    const app = synced({ visibility: "hidden", hiddenAt: NOW });
    await store(app, { items: [make.activityItem(app, { title: "secret" })] });
    expect(await readCommunity(db, app.id)).toBeNull();
    await db.delete(schema.apps).where(eq(schema.apps.id, app.id));
    expect(await readCommunity(db, app.id)).toBeNull();
  });

  test("the number of queries does not depend on the data", async () => {
    const [empty, full] = [synced(), synced()];
    const people = Array.from({ length: 10 }, () => make.githubUser());
    await store(empty);
    await store(full, {
      people,
      items: people.map(({ githubUserId }) => make.activityItem(full, { authorId: githubUserId })),
      top: people.map((person, index) => make.appContributor(full, person, { rank: index + 1 })),
    });
    const count = async (app: AppRow) => {
      const query = vi.spyOn(Client.prototype, "query");
      await read(app);
      const { length } = query.mock.calls;
      query.mockRestore();
      return length;
    };
    // The first use of a connection may set it up.
    await count(empty);
    expect(await count(full)).toBe(await count(empty));
    expect(await count(full)).toBe(4);
  });
});

describe("the slot of the tab", () => {
  const { appDetail, common, contributor, sync, time } = CATALOGUE;
  const open = async ({ id, ownerLogin, name }: AppRow) => {
    const filled = await Community({ app: { id: id, owner: ownerLogin, name } });
    const messages = { appDetail, common, contributor, sync, time };
    const html = renderToStaticMarkup(
      createElement(IntlProvider, { messages } as IntlProps, filled),
    );
    return html.replaceAll(/<[^>]+>/g, " ").replaceAll(/\s+/g, " ");
  };

  test("shows the stored 501 as 500+, and 500 as a number", async () => {
    const [many, exact] = [
      synced({ contributors: UNCOUNTED_CONTRIBUTORS }),
      synced({ contributors: UNCOUNTED_CONTRIBUTORS - 1 }),
    ];
    await store(many);
    await store(exact);
    expect(await open(many)).toMatch(/Contributors 500\+ /);
    expect(await open(many)).not.toContain("501");
    expect(await open(exact)).toMatch(/Contributors 500 /);
  });

  test("an app that is hidden while the page is made is not found", async () => {
    const app = synced({ visibility: "hidden", hiddenAt: NOW });
    await store(app);
    await expect(open(app)).rejects.toMatchObject(NOT_FOUND);
  });

  test("throws if the table cannot be read, so that the tab can say so", async () => {
    const app = synced();
    await store(app);
    await owner.execute(sql`alter table activity_items rename to away`);
    await expect(open(app)).rejects.toThrow();
  });
});
