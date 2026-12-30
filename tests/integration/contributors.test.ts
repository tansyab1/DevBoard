import { asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { storeWaitingState } from "@/features/inbox/application";
import { refreshPackageVersions } from "@/features/packages/application";
import { changeVisibility } from "@/features/portfolio/application/visibility";
import { isContributorCountIncomplete } from "@/features/trends/application";
import {
  activityItems,
  appContributors,
  apps,
  githubUsers,
  instanceState,
  metricSnapshots,
  rateLimitState,
} from "@/platform/db/schema";
import type { GithubGateway } from "@/platform/github/gateway";
import { JOBS } from "@/platform/jobs";
import { writeWithLock } from "@/platform/db/instance-lock";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import {
  backendOf,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import { appEnrich } from "@/worker/handlers/app-enrich";
import {
  ago,
  DAY,
  expectNoTrace,
  HOUR,
  MINUTE,
  SCHEDULED,
  startSyncWorld,
  type SyncWorld,
} from "./support/app-sync";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";

/*
 * The job `app-enrich` with a real database and the fake GitHub: contributors, closed items of 90 days and
 * the call of the package versions. What the package lookup does is in T-086, and the waiting state in T-092.
 */

vi.mock("@/features/packages/application", () => ({ refreshPackageVersions: vi.fn() }));
vi.mock("@/features/inbox/application", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  storeWaitingState: vi.fn(),
}));

const LIST = "GET /repos/{owner}/{repo}/contributors";
const ENRICH = "app-enrich";
const postgres = setupPostgres();
let world: SyncWorld;

beforeEach(async () => {
  vi.mocked(refreshPackageVersions).mockReset().mockResolvedValue(0);
  vi.mocked(storeWaitingState).mockReset().mockResolvedValue(0);
  world = await startSyncWorld(postgres);
  // Without a commit, GitHub has no list of contributors.
  world.content({ commits: 5 });
  world.requests();
});

interface EnrichOptions {
  readonly gateway?: GithubGateway;
  readonly index?: number;
  readonly signal?: AbortSignal;
}
/** One job, as the queue runs it. */
function enrich({ gateway, index, signal = new AbortController().signal }: EnrichOptions = {}) {
  const context = gateway ? { ...world.context, gateway } : world.context;
  return appEnrich(context).run(
    { appId: world.appIdOf(index) },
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

const people = (count: number, prefix = "person") =>
  Array.from({ length: count }, (_, index) => ({
    login: `${prefix}-${index + 1}`,
    contributions: count - index,
  }));
const top = (index = 0) =>
  world.owner
    .select({
      rank: appContributors.rank,
      login: githubUsers.login,
      commits: appContributors.commits,
      avatarUrl: githubUsers.avatarUrl,
    })
    .from(appContributors)
    .innerJoin(githubUsers, eq(githubUsers.githubUserId, appContributors.githubUserId))
    .where(eq(appContributors.appId, world.appIdOf(index)))
    .orderBy(asc(appContributors.rank));
const countOf = async (index = 0) => (await world.row(index)).contributors;
const today = () => new Date().toISOString().slice(0, 10);
const dayBefore = () => ago(DAY).toISOString().slice(0, 10);
const pointOf = async (day: string) =>
  present(
    (await world.owner.select().from(metricSnapshots).where(eq(metricSnapshots.day, day)))[0],
  );
const closedItem = (number: number, days: number, extra: object = {}) => ({
  number,
  title: `item ${number}`,
  state: "closed" as const,
  createdAt: ago((days + 1) * DAY).toISOString(),
  updatedAt: ago(days * DAY).toISOString(),
  closedAt: ago(days * DAY).toISOString(),
  ...extra,
});
const numbers = async () => (await world.items()).map(({ number }) => number);

describe("contributors", () => {
  test("top 10", async () => {
    world.content({ contributors: people(12) });
    await enrich();
    const found = await top();
    expect(found.map(({ rank, login, commits }) => [rank, login, commits])).toEqual(
      Array.from({ length: 10 }, (_, index) => [index + 1, `person-${index + 1}`, 12 - index]),
    );
    expect(found[0]?.avatarUrl).toMatch(/^https:\/\/avatars\.githubusercontent\.com\//);
    expect(await countOf()).toBe(12);
  });

  test("a later list takes the place of the one before", async () => {
    world.content({ contributors: people(12) });
    await enrich();
    world.content({
      contributors: [
        { login: "person-2", contributions: 90 },
        { login: "person-1", contributions: 80 },
      ],
    });
    await enrich();
    expect((await top()).map(({ login, commits }) => [login, commits])).toEqual([
      ["person-2", 90],
      ["person-1", 80],
    ]);
    expect(await countOf()).toBe(2);
  });

  test("a new login or picture of a person is stored, and the display name stays", async () => {
    world.content({ contributors: people(1) });
    await enrich();
    await world.owner
      .update(githubUsers)
      .set({ login: "old", avatarUrl: null, isBot: true, displayName: "A name" });
    await enrich();
    expect(await world.owner.select().from(githubUsers)).toMatchObject([
      { login: "person-1", isBot: false, displayName: "A name" },
    ]);
    expect((await top())[0]?.avatarUrl).not.toBeNull();
  });

  test("an empty repository has 0 contributors", async () => {
    await world.setApp({ contributors: 4 });
    world.content({ commits: 0, contributors: people(3) });
    await enrich();
    expect(await countOf()).toBe(0);
    expect(await top()).toEqual([]);
  });

  test("at most 5 pages", async () => {
    world.content({ contributors: people(500) });
    const pages: unknown[] = [];
    let last: object | null = null;
    // GitHub links 500 accounts at most, and so does the fake. Here there is always one more page.
    const gateway = world.watched({
      answered: (name, answer) => {
        if (name !== LIST) return answer;
        const page = answer as { readonly nextPage: Record<string, string> | null };
        const next = page.nextPage ?? { ...last, page: String(pages.length + 2) };
        last = next;
        pages.push(next);
        return { ...page, nextPage: next };
      },
    });
    await enrich({ gateway });
    expect(pages).toHaveLength(5);
    expect(await countOf()).toBe(501);
  });

  test("more than 5 pages give 500+, and a complete list gives its number", async () => {
    world.content({ contributors: people(500) });
    await enrich();
    expect(await countOf()).toBe(500);
    expect([null, 0, 500, 501].map(isContributorCountIncomplete)).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  test("the first number of today goes into the snapshot of today", async () => {
    const appId = world.appIdOf();
    await world.owner.insert(metricSnapshots).values([
      { appId, day: dayBefore(), stars: 1 },
      { appId, day: today(), stars: 2 },
    ]);
    world.content({ contributors: people(3) });
    await enrich();
    expect(await pointOf(today())).toMatchObject({ stars: 2, contributors: 3 });
    expect(await pointOf(dayBefore())).toMatchObject({ stars: 1, contributors: null });

    // One value for each day. The next one belongs to tomorrow.
    world.content({ contributors: people(4) });
    await enrich();
    expect(await countOf()).toBe(4);
    expect(await pointOf(today())).toMatchObject({ contributors: 3 });
  });

  test("another repository with the same name gives no contributors", async () => {
    world.content({ contributors: people(3) });
    await world.setApp({ githubRepoId: 987_654 });
    await expect(enrich()).rejects.toMatchObject({ message: "github_error" });
    expect([await countOf(), await top()]).toEqual([null, []]);
  });
});

describe("closed items", () => {
  test("those of the last 90 days are stored with their authors", async () => {
    world.content({
      items: [
        closedItem(1, 91),
        closedItem(2, 89, { author: "closer" }),
        closedItem(3, 5, { kind: "pull", state: "merged", author: "merger" }),
        closedItem(4, 5, { state: "open", closedAt: undefined }),
      ],
    });
    await enrich();
    expect(await world.items()).toMatchObject([
      { number: 2, kind: "issue", state: "closed", title: "item 2" },
      { number: 3, kind: "pull_request", state: "merged" },
    ]);
    const [closed, merged] = await world.items();
    expect(closed?.closedAt).toBeInstanceOf(Date);
    expect(merged?.mergedAt).toBeInstanceOf(Date);
    const authors = await world.owner.select().from(githubUsers).orderBy(asc(githubUsers.login));
    expect(authors.map(({ login }) => login)).toEqual(["closer", "merger"]);
    expect(authors.map(({ githubUserId }) => githubUserId)).toEqual([
      closed?.authorId,
      merged?.authorId,
    ]);
  });

  test("the rules for the first response get the stored ones, in the same transaction", async () => {
    vi.mocked(storeWaitingState).mockImplementation(async (tx, { observations }) => {
      expect(await tx.$count(activityItems)).toBe(1);
      return observations.length;
    });
    world.content({ items: [closedItem(2, 3), closedItem(4, 5, { state: "open" })] });
    await enrich();
    expect(vi.mocked(storeWaitingState).mock.calls.map(([, input]) => input)).toEqual([
      {
        appId: world.appIdOf(),
        observations: [
          {
            kind: "issue",
            number: 2,
            readyAt: null,
            firstOwnerResponseAt: null,
          },
        ],
      },
    ]);
  });

  test("a version that a sync has stored meanwhile stays", async () => {
    world.content({ items: [closedItem(2, 3), closedItem(3, 3)] });
    await enrich();
    const [second, third] = await world.items();
    await world.owner
      .update(activityItems)
      .set({ title: "newer", state: "open", lastActivityAt: ago(DAY) })
      .where(eq(activityItems.number, 2));
    await world.owner
      .update(activityItems)
      .set({ title: "older", state: "open", lastActivityAt: ago(9 * DAY) })
      .where(eq(activityItems.number, 3));
    vi.mocked(storeWaitingState).mockClear();
    await enrich();
    expect(await world.items()).toMatchObject([
      { id: second?.id, title: "newer", state: "open" },
      { id: third?.id, title: "item 3", state: "closed" },
    ]);
    const [[, given] = []] = vi.mocked(storeWaitingState).mock.calls;
    expect(given?.observations.map(({ number }) => number)).toEqual([3]);
  });

  test("an item without an author is stored without one", async () => {
    world.content({ items: [closedItem(2, 3, { author: null })] });
    await enrich();
    expect(await world.items()).toMatchObject([{ number: 2, authorId: null }]);
  });
});

describe("the job", () => {
  test("the handler app-enrich runs contributors, closed items of 90 days and package versions", async () => {
    world.content({ contributors: people(2), items: [closedItem(2, 3)] });
    await enrich();
    expect([await countOf(), await numbers()]).toEqual([2, [2]]);
    expect(refreshPackageVersions).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ appId: world.appIdOf() }),
    );
  });

  test("it costs 1 request and 3 queries, and one more query for each further 33 closed items", async () => {
    const purposes = new Set<string>();
    const gateway = world.watched({ asked: (_name, { purpose }) => purposes.add(purpose) });
    await enrich({ gateway });
    expect([...purposes]).toEqual(["enrich"]);
    const least = ["contributor_list", "Repository", "Issues", "PullRequests"];
    expect(world.requests()).toEqual(least);
    world.content({ items: Array.from({ length: 100 }, (_, index) => closedItem(index + 1, 3)) });
    await enrich();
    expect(world.requests()).toEqual([
      ...least.slice(0, 2),
      ...Array<string>(4).fill("Issues"),
      least[3],
    ]);
    expect(await numbers()).toHaveLength(100);
  });

  test("a failing contributors request fails only its own job", async () => {
    world.content({ contributors: people(2), items: [closedItem(2, 3)] });
    world.control.addFault({
      match: { kind: "contributor_list" },
      effect: { type: "answer", status: 500 },
      times: 20,
    });
    await world.run(SCHEDULED);
    expect(await world.row()).toMatchObject({ consecutiveFailures: 0, lastErrorCode: null });
    const before = await world.row();
    await expect(enrich()).rejects.toMatchObject({ message: "github_error" });
    expect(await world.row()).toEqual(before);
    // The other parts do not wait for it.
    expect(await numbers()).toContain(2);
    expect(refreshPackageVersions).toHaveBeenCalledOnce();
    expect(world.logged.join("\n")).toContain('"step":"contributors"');
  });

  test("failing items or packages keep nothing from the contributors", async () => {
    world.content({ contributors: people(2) });
    vi.mocked(refreshPackageVersions).mockRejectedValue(new Error("registry"));
    const gateway = world.watched({
      asked: (name) => {
        if (name === "Issues") throw new Error("items");
      },
    });
    await expect(enrich({ gateway })).rejects.toMatchObject({ message: "internal_error" });
    expect(await countOf()).toBe(2);
    expect(refreshPackageVersions).toHaveBeenCalledOnce();
  });

  test.each([
    ["hidden", () => world.setApp({ visibility: "hidden", hiddenAt: new Date() })],
    ["gone", () => world.owner.delete(apps)],
    ["of an instance that is not set up", () => world.setInstance({ status: "unconfigured" })],
  ])("an app that is %s sends no request", async (_name, change) => {
    await change();
    await enrich();
    expect(world.requests()).toEqual([]);
    expect(refreshPackageVersions).not.toHaveBeenCalled();
  });

  test.each([
    ["hidden", () => world.setApp({ visibility: "hidden", hiddenAt: new Date() })],
    [
      "hidden and shown again",
      () => world.owner.update(apps).set({ syncGeneration: sql`${apps.syncGeneration} + 1` }),
    ],
    ["purged", () => world.owner.delete(apps)],
  ])("nothing is stored of an app that was %s during the read", async (_name, change) => {
    world.content({ contributors: people(2) });
    await enrich({ gateway: world.interruptedAt("Repository", change) });
    expect(await world.owner.$count(appContributors)).toBe(0);
    world.content({ contributors: [], items: [closedItem(2, 3)] });
    await enrich({ gateway: world.interruptedAt("PullRequests", change) });
    expect(await world.items()).toEqual([]);
    expect(await world.owner.$count(githubUsers)).toBe(0);
  });

  test.each([
    ["contributors", appContributors, { contributors: people(2) }],
    ["closed items", activityItems, { items: [closedItem(2, 3)] }],
  ])(
    "%s that wait for a deletion are not stored, and it finds all",
    async (_name, table, parts) => {
      world.content(parts);
      const late = await deletionFirst(world, () => enrich());
      expect(late.tablesWithRows).toEqual([]);
      expect(late.writer.status).toBe("fulfilled");

      world = await startSyncWorld(postgres);
      world.content(parts);
      const early = await writerFirst(world, table, () => enrich());
      expect(early.tablesWithRows).toEqual([]);
    },
  );

  test("too many permissions found during the read stop the write", async () => {
    world.content({ contributors: people(2), items: [closedItem(2, 3)] });
    const gateway = world.interruptedAt("Repository", () => world.setStatus("excess_permissions"));
    await expect(enrich({ gateway })).rejects.toMatchObject({ message: "connection_error" });
    expect([await countOf(), await top(), await world.items()]).toEqual([null, [], []]);
  });

  test("a job that has to stop starts no other part", async () => {
    world.content({ contributors: people(2) });
    const stop = new AbortController();
    const gateway = world.interruptedAt("Repository", () => stop.abort(new Error("stop")));
    await expect(enrich({ gateway, signal: stop.signal })).rejects.toThrow("stop");
    expect(await countOf()).toBeNull();
    expect(world.requests()).not.toContain("Issues");
    expect(refreshPackageVersions).not.toHaveBeenCalled();
  });

  test("a job that has to stop between two parts starts no other", async () => {
    const stop = new AbortController();
    // Without a closed item, this is the last thing that the part does.
    const gateway = world.interruptedAt("PullRequests", () => stop.abort(new Error("stop")));
    await expect(enrich({ gateway, signal: stop.signal })).rejects.toThrow("stop");
    expect(refreshPackageVersions).not.toHaveBeenCalled();
  });

  test("people are changed in the order of their ID, so that two jobs do not deadlock", async () => {
    world.content({ contributors: people(2) });
    await enrich();
    const [low, high] = await world.owner
      .select()
      .from(githubUsers)
      .orderBy(asc(githubUsers.githubUserId));
    const [lowest, highest] = [present(low), present(high)];
    world.content({
      contributors: [
        { login: highest.login, contributions: 9 },
        { login: lowest.login, contributions: 1 },
      ],
    });
    await world.owner.update(githubUsers).set({ login: sql`'old-' || ${githubUsers.login}` });
    const change = (id: number) =>
      sql`update ${githubUsers} set display_name = 'x' where github_user_id = ${id}`;
    const { started } = await world.owner.transaction(async (other) => {
      await other.execute(change(lowest.githubUserId));
      const running = track(enrich());
      await waitBehind(world.owner, await backendOf(other), running, "wait for the lower ID");
      await other.execute(change(highest.githubUserId));
      return { started: running };
    });
    expect((await started.settled).status).toBe("fulfilled");
    expect((await top()).map(({ login }) => login)).toEqual([highest.login, lowest.login]);
  });

  test("two apps with the same people at the same time store both lists", async () => {
    world = await startSyncWorld(postgres, 2);
    const [first, second] = [
      people(10),
      people(10).map((one, index) => ({ ...one, contributions: index + 1 })),
    ];
    world.content(
      { commits: 5, contributors: first, items: [closedItem(2, 3, { author: "person-9" })] },
      0,
    );
    world.content(
      { commits: 5, contributors: second, items: [closedItem(2, 3, { author: "person-1" })] },
      1,
    );
    await Promise.all([enrich({ index: 0 }), enrich({ index: 1 })]);
    expect((await top(0)).map(({ login }) => login)).toEqual(first.map(({ login }) => login));
    expect((await top(1)).map(({ login }) => login)).toEqual(
      [...second].reverse().map(({ login }) => login),
    );
  });

  test("no name of GitHub is in a log or a job", async () => {
    world.content({ contributors: people(2, "secret-person") });
    world.control.addFault({
      match: { kind: "issue_list" },
      effect: { type: "answer", status: 500 },
      times: 20,
    });
    await enrich();
    await expectNoTrace(world, "secret-person");
  });
});

describe("without room or access", () => {
  const enrichJobs = async () => (await world.queued(ENRICH)).length;
  const endJobs = () =>
    world.owner.execute(sql`update pgboss.job set state = 'failed' where name = ${ENRICH}`);

  const spendBudget = () =>
    world.owner
      .update(rateLimitState)
      .set({ used: 2_400, resetAt: ago(-HOUR), refilledAt: ago(0) });

  test("a job without budget sends nothing, queues nothing and keeps what is stored", async () => {
    world.content({ contributors: people(2) });
    await enrich();
    world.content({ contributors: people(3) });
    world.requests();
    await spendBudget();
    await expect(enrich()).rejects.toMatchObject({ message: "rate_limited" });
    expect(world.requests()).toEqual([]);
    expect([await countOf(), await enrichJobs()]).toEqual([2, 0]);
  });

  test.each([
    ["suspended", () => world.control.updateInstallation({ id: INSTALLATION_ID, suspended: true })],
    ["gone", () => world.control.removeInstallation({ id: INSTALLATION_ID })],
  ])(
    "an installation that is %s keeps what is stored, and nothing is queued",
    async (_name, change) => {
      world.content({ contributors: people(2) });
      await enrich();
      world.requests();
      change();
      await expect(enrich()).rejects.toThrow();
      // Each step has asked once at most.
      expect(world.requests().length).toBeLessThanOrEqual(2);
      expect([await countOf(), (await top()).length, await enrichJobs()]).toEqual([2, 2, 0]);
    },
  );

  test("open, question 25: without budget after the import, the contributors wait for a change or the next full pass", async () => {
    world.content({ contributors: people(2) });
    // The second sync stores the validator that the first one leaves out.
    await world.run(SCHEDULED);
    await world.makeDue();
    await world.run(SCHEDULED);
    expect(await enrichJobs()).toBe(1);
    await spendBudget();
    await expect(enrich()).rejects.toMatchObject({ message: "rate_limited" });
    await endJobs();
    await world.owner.update(rateLimitState).set({ used: 0 });

    // There is room again, but nothing has changed.
    await world.makeDue();
    await world.run(SCHEDULED);
    expect([await enrichJobs(), await countOf()]).toEqual([1, null]);
    await world.makeDue({ lastFullSyncAt: ago(DAY + MINUTE) });
    await world.run(SCHEDULED);
    expect(await enrichJobs()).toBe(2);
    await enrich();
    expect(await countOf()).toBe(2);
  });

  test("the job of a sync has the payload that the handler takes", async () => {
    await world.run(SCHEDULED);
    expect(await world.queued(ENRICH)).toMatchObject([{ data: { appId: world.appIdOf() } }]);
    expect(JOBS.appEnrich.retryLimit).toBe(0);
    expect(await world.owner.$count(instanceState)).toBe(1);
  });
});

describe("a hide and the store at the same time", () => {
  const hide = async () => {
    const { dataGeneration: generation } = present(
      (await world.owner.select().from(instanceState))[0],
    );
    const change = { appId: world.appIdOf(), generation, visibility: "hidden" } as const;
    return changeVisibility(world.app, change);
  };
  /** Keeps every write to `apps` waiting while `act` runs. Locks on its rows are given. */
  const whileClosed = (act: (barrier: number) => Promise<void>) =>
    world.owner.transaction(async (transaction) => {
      await transaction.execute(sql`lock table ${apps} in share mode`);
      await act(await backendOf(transaction));
    });
  const hidden = { status: "fulfilled", value: { outcome: "written", value: true } };
  const done = { status: "fulfilled", value: undefined };

  test("the hide comes first: the store waits for it and stores nothing", async () => {
    world.content({ contributors: people(2) });
    const [read, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const gateway = world.interruptedAt(LIST, async () => {
      read.resolve();
      await goOn.promise;
    });
    const running = track(enrich({ gateway }));
    await read.promise;
    let hiding = track(Promise.resolve<unknown>(undefined));
    await whileClosed(async (barrier) => {
      hiding = track(hide());
      const hider = await waitBehind(world.owner, barrier, hiding, "hold the hide open");
      goOn.resolve();
      await waitBehind(world.owner, hider, running, "wait for the hide");
    });
    expect([await hiding.settled, await running.settled]).toEqual([hidden, done]);
    expect([await world.owner.$count(appContributors), await countOf()]).toEqual([0, null]);
  });

  test("the store comes first: the hide waits for it, and what was stored stays", async () => {
    world.content({ contributors: people(2) });
    let [running, hiding] = [
      track(Promise.resolve<unknown>(undefined)),
      track(Promise.resolve<unknown>(undefined)),
    ];
    await whileClosed(async (barrier) => {
      running = track(enrich());
      const storer = await waitBehind(world.owner, barrier, running, "hold the store open");
      hiding = track(hide());
      await waitBehind(world.owner, storer, hiding, "wait for the store");
    });
    expect([await running.settled, await hiding.settled]).toEqual([done, hidden]);
    expect((await world.row()).visibility).toBe("hidden");
    expect([await world.owner.$count(appContributors), await countOf()]).toEqual([2, 2]);
  });
});
