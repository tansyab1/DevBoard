import { beforeEach, describe, expect, test, vi } from "vitest";
import { refreshFirstTime } from "@/features/inbox/application/first-time";
import { refreshPackageVersions } from "@/features/packages/application";
import {
  readEnrichTarget,
  requestOf,
  storeOfApp,
} from "@/features/trends/application/contributors";
import { activityItems } from "@/platform/db/schema";
import { writeWithLock } from "@/platform/db/instance-lock";
import type { GithubGateway } from "@/platform/github/gateway";
import { deletionFirst, writerFirst } from "@/tests/support/deletion-race";
import { appEnrich } from "@/worker/handlers/app-enrich";
import { ago, DAY, HOUR, OWNER, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";

/* The first-time check of `app-enrich` (R-027) with a real database, the fake GitHub and a real sync before. */

vi.mock("@/features/packages/application", () => ({ refreshPackageVersions: vi.fn() }));

/** The kind that the fake gives to a REST list of issues. */
const SEARCH = "issue_list";
const postgres = setupPostgres();
let world: SyncWorld;

beforeEach(async () => {
  vi.mocked(refreshPackageVersions).mockReset().mockResolvedValue(0);
  world = await startSyncWorld(postgres);
});

/** One job, as the queue runs it. */
function enrich(
  gateway: GithubGateway = world.context.gateway,
  signal = new AbortController().signal,
) {
  return appEnrich({ ...world.context, gateway }).run(
    { appId: world.appIdOf() },
    {
      jobId: "",
      signal,
      write: (db, lock, write) => {
        signal.throwIfAborted();
        return writeWithLock(db, lock, write);
      },
    },
  );
}

const at = (ms: number) => `${ago(ms).toISOString().slice(0, 19)}Z`;
const issueOf = (number: number, author: string | null, days: number, extra: object = {}) => ({
  ...{ number, title: `item ${number}`, author },
  ...{ createdAt: at(days * DAY), updatedAt: at(days * DAY) },
  ...extra,
});
/** Too old for the closed items of 90 days, so only the search knows it. */
const oldItem = (number: number, author: string, extra: object = {}) =>
  issueOf(number, author, 300, {
    state: "closed",
    closedAt: at(200 * DAY),
    ...extra,
    updatedAt: at(200 * DAY),
  });
const badges = async () =>
  (await world.items()).filter(({ isFirstTime }) => isFirstTime).map(({ number }) => number);
/** A sync may ask for the list too, but never for the items of one author. */
const searches = () => {
  const lists = world.control.requests({ kind: SEARCH }).filter(({ query }) => "creator" in query);
  world.control.clearRequests();
  return lists.length;
};
/** The sync first, as in the product. */
async function given(items: Parameters<SyncWorld["content"]>[0]["items"]) {
  world.content({ items });
  await world.run();
}

describe("the check", () => {
  test("a real app-enrich job stores who is a first-time contributor", async () => {
    const merged = { kind: "pull", state: "merged" };
    const unmerged = { kind: "pull", state: "closed" };
    await given([
      oldItem(1, "had-unmerged", unmerged),
      oldItem(2, "had-merged", merged),
      oldItem(3, "had-issue"),
      issueOf(11, "new-one", 4),
      issueOf(12, "had-unmerged", 3, { kind: "pull" }),
      issueOf(13, "had-merged", 2),
      issueOf(14, "had-issue", 1, { kind: "pull" }),
    ]);
    expect(await badges()).toEqual([]);
    world.requests();
    await enrich();
    expect(await badges()).toEqual([11, 12]);
    expect(searches()).toBe(4);
  });

  test("only the first of several items of a new author has the badge, for one search", async () => {
    await given([issueOf(1, "new-one", 3), issueOf(2, "new-one", 2), issueOf(3, "new-one", 1)]);
    world.requests();
    await enrich();
    expect(await badges()).toEqual([1]);
    expect(searches()).toBe(1);
  });

  test("an earlier issue or merged pull request that is stored here saves the search", async () => {
    const closed = { state: "closed", closedAt: at(HOUR), updatedAt: at(HOUR) };
    await given([
      issueOf(1, "had-issue", 9, closed),
      issueOf(2, "had-merged", 9, { ...closed, kind: "pull", state: "merged" }),
      issueOf(3, "had-issue", 2),
      issueOf(4, "had-merged", 1),
    ]);
    world.requests();
    await enrich();
    expect([searches(), await badges()]).toEqual([0, []]);
  });

  test("an item that needs no answer sends no search", async () => {
    await given([
      issueOf(1, OWNER.login, 1),
      issueOf(2, "renovate[bot]", 1),
      issueOf(3, "drafter", 1, { kind: "pull", draft: true }),
      issueOf(4, "answered", 1, { comments: [{ author: OWNER.login, at: at(HOUR) }] }),
      issueOf(5, "closer", 2, { state: "closed", closedAt: at(DAY) }),
    ]);
    world.requests();
    await enrich();
    expect([searches(), await badges()]).toEqual([0, []]);
  });

  test("an item without an author sends no search", async () => {
    await given([issueOf(1, null, 1)]);
    world.requests();
    await enrich();
    expect([searches(), await badges()]).toEqual([0, []]);
  });

  test("an account that an import made up (Mannequin) is an unknown author, like a deleted one", async () => {
    await given([issueOf(1, "mannequin-imported", 1)]);
    world.requests();
    await enrich();
    expect(await world.items()).toMatchObject([{ number: 1, authorId: null, isFirstTime: false }]);
    expect(searches()).toBe(0);
  });

  test("a sync sends no search for earlier items", async () => {
    await given([issueOf(1, "new-one", 1)]);
    expect(searches()).toBe(0);
    await world.makeDue({ lastFullSyncAt: ago(DAY + HOUR) });
    await world.run();
    expect(searches()).toBe(0);
  });
});

describe("a later job", () => {
  test("keeps a badge without a search, also when a sync stores the item again", async () => {
    await given([issueOf(1, "new-one", 1)]);
    await enrich();
    world.content({ items: [issueOf(1, "new-one", 1, { title: "other", updatedAt: at(0) })] });
    await world.makeDue();
    await world.run();
    world.requests();
    await enrich();
    expect([searches(), await badges()]).toEqual([0, [1]]);
  });

  test("takes the badge away when an earlier pull request was merged, without a search", async () => {
    const pull = issueOf(1, "new-one", 3, { kind: "pull" });
    await given([pull, issueOf(2, "new-one", 2)]);
    await enrich();
    expect(await badges()).toEqual([1, 2]);
    const merged = { ...pull, state: "merged" as const, updatedAt: at(0) };
    world.content({ items: [merged, issueOf(2, "new-one", 2)] });
    await world.makeDue();
    await world.run();
    world.requests();
    await enrich();
    expect(searches()).toBe(0);
    expect((await world.items()).find(({ number }) => number === 2)?.isFirstTime).toBe(false);
  });

  test("asks for 20 authors at most, and for the others later", async () => {
    await given(
      Array.from({ length: 30 }, (_, index) => issueOf(index + 1, `person-${index}`, 40 - index)),
    );
    world.requests();
    await enrich();
    expect([searches(), (await badges()).length]).toEqual([20, 20]);
    await enrich();
    expect([searches(), (await badges()).length]).toEqual([10, 30]);
  });
});

describe("when something goes wrong", () => {
  const refuse = (status: number, times = 1) =>
    world.control.addFault({ match: { kind: SEARCH }, effect: { type: "answer", status }, times });

  test("an author whose search GitHub refuses gets no badge", async () => {
    await given([issueOf(1, "refused", 1), issueOf(2, "new-one", 2)]);
    // The newest item is asked for first.
    refuse(422);
    await enrich();
    expect(await badges()).toEqual([2]);
  });

  test("a 422 for the creator does not fail the job", async () => {
    await given([issueOf(1, "refused", 1)]);
    refuse(422);
    await expect(enrich()).resolves.toBeUndefined();
    expect(await badges()).toEqual([]);
    expect(refreshPackageVersions).toHaveBeenCalledOnce();
  });

  test("another error fails the job, but what was found before it is stored", async () => {
    await given([issueOf(1, "second", 2), issueOf(2, "first", 1)]);
    let count = 0;
    const gateway = world.watched({
      asked: (name) => {
        if (!name.endsWith("/issues")) return;
        count += 1;
        if (count === 2) refuse(500, 20);
      },
    });
    await expect(enrich(gateway)).rejects.toMatchObject({ message: "github_error" });
    expect(await badges()).toEqual([2]);
    expect(world.logged.join("\n")).toContain('"step":"first_time"');
    expect(refreshPackageVersions).toHaveBeenCalledOnce();
  });

  test("a job that has to stop during a search stores nothing", async () => {
    await given([issueOf(1, "new-one", 1)]);
    const stop = new AbortController();
    const gateway = world.watched({
      answered: (name, answer) => {
        if (name.endsWith("/issues")) stop.abort(new Error("stop"));
        return answer;
      },
    });
    await expect(enrich(gateway, stop.signal)).rejects.toThrow("stop");
    expect(await badges()).toEqual([]);
  });

  test("an app that is hidden during the search gets no badge", async () => {
    await given([issueOf(1, "new-one", 1)]);
    const gateway = world.watched({
      answered: async (name, answer) => {
        if (name.endsWith("/issues"))
          await world.setApp({ visibility: "hidden", hiddenAt: new Date() });
        return answer;
      },
    });
    await enrich(gateway);
    expect(await badges()).toEqual([]);
  });

  test("another repository with the same name gives no badge", async () => {
    await given([issueOf(1, "new-one", 1)]);
    let isSearched = false;
    const gateway = world.watched({
      answered: (name, answer) => {
        if (name.endsWith("/issues")) isSearched = true;
        if (name !== "Repository" || !isSearched) return answer;
        const { data } = answer as { data: { repository: object } };
        return {
          ...(answer as object),
          data: { repository: { ...data.repository, databaseId: 1 } },
        };
      },
    });
    await expect(enrich(gateway)).rejects.toThrow();
    expect(await badges()).toEqual([]);
  });

  test("a check that waits for a deletion is not stored", async () => {
    await given([issueOf(1, "new-one", 1)]);
    // Every request is answered before the deletion comes, so only the write is left to wait for it.
    const [answered, deletion] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const gateway = world.interruptedAt("Repository", async () => {
      answered.resolve();
      await deletion.promise;
    });
    const running = checkOnly(gateway);
    await answered.promise;
    const late = await deletionFirst(world, () => {
      deletion.resolve();
      return running;
    });
    expect(late.tablesWithRows).toEqual([]);
    expect(late.writer).toEqual({ status: "fulfilled", value: undefined });

    world = await startSyncWorld(postgres);
    await given([issueOf(1, "new-one", 1)]);
    const early = await writerFirst(world, activityItems, () => checkOnly());
    expect(early.tablesWithRows).toEqual([]);
  });
});

/** The check alone: the other parts of the job wait for the deletion in their own tests. */
async function checkOnly(gateway: GithubGateway = world.context.gateway) {
  const { signal } = new AbortController();
  const appId = world.appIdOf();
  const context = { ...world.context, gateway, signal, write: writeWithLock };
  const target = present(await readEnrichTarget(context.database, appId));
  await refreshFirstTime({
    ...{ ...context, appId, turn: 0 },
    request: requestOf(target, context),
    store: (store) => storeOfApp(context, target, store),
  });
}
