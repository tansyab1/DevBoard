import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { refreshFirstTime, type FirstTimeCheck } from "@/features/inbox/application/first-time";
import { refreshPackageVersions } from "@/features/packages/application";
import {
  readEnrichTarget,
  requestOf,
  storeOfApp,
} from "@/features/trends/application/contributors";
import { activityItems, githubUsers } from "@/platform/db/schema";
import { writeWithLock } from "@/platform/db/instance-lock";
import { GatewayError, type GatewayErrorCode, type GithubGateway } from "@/platform/github/gateway";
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
/** Whose items were asked for since the last call, in this order. */
const creators = () => {
  const lists = world.control
    .requests({ kind: SEARCH })
    .flatMap(({ query }) => query.creator ?? []);
  world.control.clearRequests();
  return lists;
};
/** `null`: nobody has looked yet. */
const stateOf = async (number: number) =>
  (await world.items()).find((item) => item.number === number)?.isFirstTime;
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
    expect(await world.items()).toMatchObject([{ number: 1, authorId: null, isFirstTime: null }]);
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

  test("20 authors in a job, the oldest item first, until each was looked up once", async () => {
    // All have an old issue that is not stored here, so no badge says who was looked up.
    const authors = Array.from({ length: 45 }, (_, index) => `person-${index}`);
    await given([
      ...authors.map((author, index) => oldItem(index + 1, author)),
      ...authors.map((author, index) => issueOf(index + 101, author, 60 - index)),
    ]);
    const jobs: string[][] = [];
    for (let day = 0; day < 4; day++) {
      await enrich();
      jobs.push(creators());
      // Nothing changes at GitHub. The daily full pass asks for the next job all the same.
      await world.owner.execute("delete from pgboss.job where name = 'app-enrich'");
      await world.makeDue({ lastFullSyncAt: ago(DAY + HOUR) });
      await world.run();
      expect(await world.queued("app-enrich")).toHaveLength(1);
      creators();
    }
    expect(jobs.map((asked) => asked.length)).toEqual([20, 20, 5, 0]);
    expect(jobs.flat()).toEqual(authors);
    expect(await badges()).toEqual([]);
  });

  test("knows the next item of an author who had no badge, without a search", async () => {
    const pull = issueOf(11, "had-issue", 3, { kind: "pull" });
    await given([oldItem(1, "had-issue"), pull]);
    await enrich();
    expect(creators()).toEqual(["had-issue"]);
    world.content({ items: [oldItem(1, "had-issue"), pull, issueOf(12, "had-issue", 0)] });
    await world.makeDue();
    await world.run();
    expect(await stateOf(12)).toBeNull();
    creators();
    await enrich();
    expect([creators(), await stateOf(12)]).toEqual([[], false]);
  });

  test("asks and writes nothing when each item has its answer", async () => {
    await given([
      issueOf(1, "had-issue", 9, { state: "closed", closedAt: at(HOUR), updatedAt: at(HOUR) }),
      issueOf(2, "had-issue", 2),
      issueOf(3, "new-one", 1),
    ]);
    await enrich();
    expect([await stateOf(2), await stateOf(3)]).toEqual([false, true]);
    const calls: string[] = [];
    await checkOnly(world.watched({ asked: (name) => calls.push(name) }), () => {
      calls.push("write");
      return Promise.resolve();
    });
    expect(calls).toEqual([]);
  });

  test("an earlier item of another app does not count", async () => {
    world = await startSyncWorld(postgres, 2);
    await given([issueOf(1, "new-one", 1)]);
    const [item] = await world.owner.select().from(activityItems);
    const openedAt = ago(9 * DAY);
    await world.owner.insert(activityItems).values({
      ...present(item),
      id: randomUUID(),
      appId: world.appIdOf(1),
      number: 99,
      openedAt,
    });
    await enrich();
    expect(await stateOf(1)).toBe(true);
  });

  /** GitHub has given the author another login since the last sync that met him. */
  const storeLogin = (login: string) => world.owner.update(githubUsers).set({ login });

  test("an author who was renamed gets no badge from an empty list", async () => {
    await given([oldItem(1, "new-name"), issueOf(11, "new-name", 1)]);
    await storeLogin("old-name");
    await enrich();
    expect([creators(), await stateOf(11)]).toEqual([["old-name"], false]);
    // `false` is an answer: he takes no place in the next jobs.
    await enrich();
    expect(creators()).toEqual([]);
  });

  test("an author whose old login belongs to somebody else gets no badge from that list", async () => {
    const unmerged = { kind: "pull", state: "closed" };
    await given([
      oldItem(1, "new-name"),
      oldItem(2, "other-person", unmerged),
      issueOf(11, "new-name", 1),
    ]);
    await storeLogin("other-person");
    await enrich();
    expect([creators(), await stateOf(11)]).toEqual([["other-person"], false]);
  });

  test("a list of 100 items that does not reach the item gives no badge", async () => {
    const unmerged = { kind: "pull", state: "closed" };
    await given([
      ...Array.from({ length: 100 }, (_, index) => oldItem(index + 1, "busy", unmerged)),
      // Later than those, and like them not stored here.
      { ...oldItem(101, "busy"), createdAt: at(250 * DAY) },
      issueOf(102, "busy", 1),
    ]);
    await enrich();
    expect([creators(), await stateOf(102)]).toEqual([["busy"], false]);
  });

  test("a badge does not outlive the account of its author", async () => {
    await given([issueOf(1, "new-one", 1)]);
    await enrich();
    expect(await badges()).toEqual([1]);
    await world.owner.execute("update activity_items set author_id = null");
    await enrich();
    expect(await badges()).toEqual([]);
  });
});

describe("when something goes wrong", () => {
  const refuse = (status: number, times = 1) =>
    world.control.addFault({ match: { kind: SEARCH }, effect: { type: "answer", status }, times });

  test("an author whose search GitHub refuses gets no badge", async () => {
    await given([issueOf(1, "refused", 2), issueOf(2, "new-one", 1)]);
    // The oldest item is asked for first.
    refuse(422);
    await enrich();
    expect(await badges()).toEqual([2]);
  });

  /** A gateway in which the searches for these authors fail, and with `isOut` everything after them. */
  const failing = (authors: readonly string[], code: GatewayErrorCode, isOut = false) => {
    let hasFailed = false;
    return world.watched({
      asked: (_, request) => {
        const creator = "route" in request ? request.parameters?.creator : undefined;
        if (!authors.includes(String(creator)) && !(isOut && hasFailed)) return;
        hasFailed = true;
        throw new GatewayError(code);
      },
    });
  };

  test.each(["invalid_response", "refused", "invalid_request"] as const)(
    "%s for one author stops nobody else, and he is not asked for again",
    async (code) => {
      await given([issueOf(1, "broken", 3), issueOf(2, "second", 2), issueOf(3, "third", 1)]);
      await expect(enrich(failing(["broken"], code))).resolves.toBeUndefined();
      expect([await badges(), await stateOf(1)]).toEqual([[2, 3], false]);
      creators();
      await enrich();
      expect(creators()).toEqual([]);
    },
  );

  test.each(["timeout", "network", "server_error"] as const)(
    "%s for one author stops nobody else, and the next job asks for him again",
    async (code) => {
      await given([issueOf(1, "broken", 3), issueOf(2, "second", 2), issueOf(3, "third", 1)]);
      await expect(enrich(failing(["broken"], code))).resolves.toBeUndefined();
      expect([await badges(), await stateOf(1)]).toEqual([[2, 3], null]);
      creators();
      await enrich();
      expect([creators(), await badges()]).toEqual([["broken"], [1, 2, 3]]);
    },
  );

  test("authors who always fail take no place from the others", async () => {
    const broken = ["broken-1", "broken-2", "broken-3", "broken-4"];
    const authors = [...broken, ...Array.from({ length: 25 }, (_, index) => `person-${index}`)];
    await given(authors.map((author, index) => issueOf(index + 1, author, 40 - index)));
    const gateway = failing(broken, "timeout");
    creators();
    await enrich(gateway);
    expect(creators()).toEqual(authors.slice(4, 24));
    await enrich(gateway);
    expect(creators()).toEqual(authors.slice(24));
    expect(await badges()).toHaveLength(25);
  });

  test("after 5 such failures the job stops and fails, and keeps what it has found", async () => {
    const broken = ["broken-1", "broken-2", "broken-3", "broken-4", "broken-5"];
    const authors = ["first", ...broken, "last"];
    await given(authors.map((author, index) => issueOf(index + 1, author, 40 - index)));
    creators();
    await expect(enrich(failing(broken, "timeout"))).rejects.toThrow();
    expect([creators(), await badges()]).toEqual([["first"], [1]]);
  });

  test("an outage stops the searches, and leaves the others for the next job", async () => {
    await given([issueOf(1, "first", 3), issueOf(2, "second", 2), issueOf(3, "third", 1)]);
    await expect(enrich(failing(["second"], "server_error", true))).rejects.toThrow();
    // What was found before it is kept, and the other parts of the job go on.
    expect([await stateOf(1), await stateOf(2), await stateOf(3)]).toEqual([true, null, null]);
    expect(world.logged.join("\n")).toContain('"step":"first_time"');
    expect(refreshPackageVersions).toHaveBeenCalledOnce();
    creators();
    await enrich();
    expect([creators(), await badges()]).toEqual([
      ["second", "third"],
      [1, 2, 3],
    ]);
  });

  test.each(["no_budget", "rate_limited", "github_unavailable", "token_refused"] as const)(
    "%s stops the searches at once",
    async (code) => {
      await given([issueOf(1, "first", 3), issueOf(2, "second", 2), issueOf(3, "third", 1)]);
      await expect(enrich(failing(["second"], code))).rejects.toThrow();
      expect(creators()).toEqual(["first"]);
      expect([await stateOf(1), await stateOf(2), await stateOf(3)]).toEqual([true, null, null]);
    },
  );

  test("a 422 for the creator does not fail the job", async () => {
    await given([issueOf(1, "refused", 1)]);
    refuse(422);
    await expect(enrich()).resolves.toBeUndefined();
    expect(await badges()).toEqual([]);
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

  test("another repository with the same name is not searched, and nothing is stored", async () => {
    await given([issueOf(1, "new-one", 1)]);
    const gateway = world.watched({
      answered: (name, answer) => {
        if (name !== "Repository") return answer;
        const { data } = answer as { data: { repository: object } };
        return {
          ...(answer as object),
          data: { repository: { ...data.repository, databaseId: 1 } },
        };
      },
    });
    await expect(enrich(gateway)).rejects.toThrow();
    expect([creators(), await stateOf(1)]).toEqual([[], null]);
  });

  test("a check that waits for a deletion is not stored", async () => {
    await given([issueOf(1, "new-one", 1)]);
    // Every request is answered before the deletion comes, so only the write is left to wait for it.
    const [answered, deletion] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const gateway = world.interruptedAt("GET /repos/{owner}/{repo}/issues", async () => {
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
async function checkOnly(
  gateway: GithubGateway = world.context.gateway,
  store?: FirstTimeCheck["store"],
) {
  const { signal } = new AbortController();
  const appId = world.appIdOf();
  const context = { ...world.context, gateway, signal, write: writeWithLock };
  const target = present(await readEnrichTarget(context.database, appId));
  await refreshFirstTime({
    ...{ ...context, appId },
    request: requestOf(target, context),
    store: store ?? ((write) => storeOfApp(context, target, write)),
  });
}
