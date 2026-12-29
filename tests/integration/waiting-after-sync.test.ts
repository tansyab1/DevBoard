import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import {
  isWaitingItem,
  storeWaitingState,
  waitingSinceTime,
} from "@/features/inbox/application/ports/waiting";
import { isWaiting, waitingSince, type Author } from "@/features/inbox/domain/waiting";
import { activityItems, githubUsers } from "@/platform/db/schema";
import { writeWithLock } from "@/platform/db/instance-lock";
import { DAY, HOUR, ago, MINUTE, OWNER, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { LOCK } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";

/* The waiting state of R-027 with a real database, the fake GitHub and the real sync. */

const postgres = setupPostgres();
let world: SyncWorld;

beforeEach(async () => {
  world = await startSyncWorld(postgres, 2);
});

/** GitHub gives whole seconds. */
const at = (ms: number) => `${ago(ms).toISOString().slice(0, 19)}Z`;
const waiting = async () =>
  (
    await world.app
      .select({ number: activityItems.number })
      .from(activityItems)
      .where(isWaitingItem)
      .orderBy(waitingSinceTime, activityItems.id)
  ).map(({ number }) => number);
const item = async (number: number) =>
  present((await world.items()).find((found) => found.number === number));
const syncAgain = async () => {
  await world.makeDue();
  await world.run();
};

describe("after a sync", () => {
  test("a sync of the fake stores the waiting state through its port", async () => {
    const [draftAt, readyAt, answeredAt] = [at(8 * DAY), at(2 * DAY), at(HOUR)];
    const draftChanges = [
      { at: draftAt, draft: true },
      { at: readyAt, draft: false },
    ];
    const answer = { author: OWNER.login, at: answeredAt };
    world.content({
      items: [
        { number: 1, title: "old PR", kind: "pull", createdAt: at(9 * DAY), draftChanges },
        { number: 2, title: "issue", createdAt: at(3 * DAY) },
        { number: 3, title: "answered", createdAt: at(DAY), comments: [answer] },
        { number: 4, title: "reviewed", kind: "pull", createdAt: at(DAY), reviews: [answer] },
        { number: 5, title: "draft", kind: "pull", draft: true, createdAt: at(DAY) },
        { number: 6, title: "own", author: OWNER.login, createdAt: at(DAY) },
        { number: 7, title: "bot", author: "renovate[bot]", createdAt: at(DAY) },
        { number: 8, title: "deleted author", author: null, createdAt: at(HOUR) },
      ],
    });
    await world.run();

    expect(await item(1)).toMatchObject({ readyAt: new Date(readyAt), firstOwnerResponseAt: null });
    expect(await item(2)).toMatchObject({ readyAt: null, firstOwnerResponseAt: null });
    for (const number of [3, 4]) {
      expect(await item(number)).toMatchObject({ firstOwnerResponseAt: new Date(answeredAt) });
    }
    // The longest wait first. The pull request is older, but has waited only since it became ready.
    expect(await waiting()).toEqual([2, 1, 8]);
  });

  test("an answer on GitHub ends the wait, and an answer that was deleted begins it again", async () => {
    const issue = { number: 1, title: "issue", createdAt: at(3 * DAY), updatedAt: at(3 * DAY) };
    world.content({ items: [issue] });
    await world.run();
    expect(await waiting()).toEqual([1]);

    const comments = [{ author: OWNER.login, at: at(MINUTE) }];
    world.content({ items: [{ ...issue, updatedAt: at(MINUTE), comments }] });
    await syncAgain();
    expect(await waiting()).toEqual([]);

    world.content({ items: [{ ...issue, updatedAt: at(0) }] });
    await syncAgain();
    expect((await item(1)).firstOwnerResponseAt).toBeNull();
    expect(await waiting()).toEqual([1]);
  });

  test("a closed item waits no more, and a reopened one waits since it was opened", async () => {
    const issue = { number: 1, title: "issue", createdAt: at(3 * DAY), updatedAt: at(3 * DAY) };
    world.content({ items: [issue] });
    await world.run();
    const closed = { state: "closed" as const, closedAt: at(MINUTE), updatedAt: at(MINUTE) };
    world.content({ items: [{ ...issue, ...closed }] });
    await syncAgain();
    expect(await waiting()).toEqual([]);

    world.content({ items: [{ ...issue, updatedAt: at(0) }] });
    await syncAgain();
    expect(await waiting()).toEqual([1]);
    const found = await item(1);
    expect(waitingSince(found)).toEqual(new Date(issue.createdAt));
  });
});

describe("the port", () => {
  const readyAt = ago(DAY);
  const firstOwnerResponseAt = ago(HOUR);
  const store = async (
    observations: Parameters<typeof storeWaitingState>[1]["observations"],
    index = 0,
  ) => {
    const appId = world.appIdOf(index);
    const result = await writeWithLock(world.app, LOCK, (tx) =>
      storeWaitingState(tx, { appId, observations }),
    );
    return result.outcome === "written" ? result.value : result.outcome;
  };
  const insert = (values: Partial<typeof activityItems.$inferInsert> = {}, index = 0) =>
    world.owner.insert(activityItems).values({
      appId: world.appIdOf(index),
      ...{ kind: "issue", number: 1, title: "", state: "open", url: "https://github.com/a/b" },
      ...{ openedAt: ago(2 * DAY), lastActivityAt: ago(HOUR) },
      ...values,
    });

  test("changes exactly the named items of this app and gives the number of changed ones", async () => {
    await insert();
    await insert({ number: 2 });
    await insert({ number: 3, readyAt });
    await insert({}, 1);
    const one = { kind: "issue", number: 1, readyAt: null, firstOwnerResponseAt } as const;
    const same = { kind: "issue", number: 3, readyAt, firstOwnerResponseAt: null } as const;
    const gone = { ...one, number: 99 };
    const otherKind = { ...one, kind: "pull_request", number: 2 } as const;
    expect(await store([one, same, gone, otherKind])).toBe(1);
    expect(await store([one, same])).toBe(0);
    expect(await store([])).toBe(0);
    const rows = await world.owner.select().from(activityItems);
    const answered = rows.filter((row) => row.firstOwnerResponseAt !== null);
    expect(answered).toMatchObject([{ appId: world.appIdOf(), number: 1, firstOwnerResponseAt }]);
  });

  test("leaves the badge as it is", async () => {
    await insert({ isFirstTime: true });
    await store([{ kind: "issue", number: 1, readyAt, firstOwnerResponseAt }]);
    expect(await item(1)).toMatchObject({ isFirstTime: true, readyAt, firstOwnerResponseAt });
  });

  test("the condition for the database is the same rule as isWaiting()", async () => {
    const people: readonly (Author | null)[] = [
      null,
      { id: 501, isBot: false },
      { id: 502, isBot: true },
      { id: OWNER.githubUserId, isBot: false },
    ];
    await world.owner
      .insert(githubUsers)
      .values(
        people.flatMap((person) =>
          person ? [{ githubUserId: person.id, login: `u${person.id}`, isBot: person.isBot }] : [],
        ),
      )
      .onConflictDoNothing();
    const facts = people.flatMap((author) =>
      (["open", "closed", "merged"] as const).flatMap((state) =>
        [true, false].flatMap((isDraft) =>
          [null, firstOwnerResponseAt].map((answer) => ({
            ...{ author, state, isDraft, firstOwnerResponseAt: answer },
          })),
        ),
      ),
    );
    for (const [index, { author, ...values }] of facts.entries()) {
      await insert({ ...values, number: index + 1, authorId: author?.id ?? null });
    }
    const expected = facts.flatMap((fact, index) =>
      isWaiting(fact, OWNER.githubUserId) ? [index + 1] : [],
    );
    expect(expected).toHaveLength(2);
    expect((await waiting()).toSorted((a, b) => a - b)).toEqual(expected);
  });

  test("the query of the inbox can use the index activity_items_waiting", async () => {
    const plan = await world.owner.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      await tx.execute(sql`set local enable_sort = off`);
      const query = tx
        .select({ id: activityItems.id })
        .from(activityItems)
        .where(and(isWaitingItem, eq(activityItems.kind, "issue")))
        .orderBy(waitingSinceTime, activityItems.id);
      return tx.execute(sql`explain ${query}`);
    });
    expect(JSON.stringify(plan.rows)).toContain("activity_items_waiting");
  });
});
