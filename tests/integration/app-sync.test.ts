import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  ago,
  DAY,
  HOUR,
  MINUTE,
  SCHEDULED,
  SHARED,
  startSyncWorld,
  type SyncWorld,
} from "./support/app-sync";
import { storeWaitingState } from "@/features/inbox/application";
import {
  applyAppSettings,
  prepareDocuments,
  storeDocuments,
} from "@/features/repo-content/application";
import { queueAppSync, startSyncRun } from "@/features/sync/application";
import { queueStarBackfill, startTrends, writeSnapshot } from "@/features/trends/application";
import { recordUsageEvent } from "@/features/usage/application";
import { readInstanceState, writeWithLock } from "@/platform/db/instance-lock";
import {
  activityItems,
  apps,
  githubUsers,
  metricSnapshots,
  milestones,
  releases,
  repoDocuments,
  starBackfills,
} from "@/platform/db/schema";
import { JOBS } from "@/platform/jobs";
import { LOCK } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";

/** The real functions, whose calls are counted. */
const { counted } = vi.hoisted(() => ({
  counted: async (importOriginal: () => Promise<unknown>) =>
    Object.fromEntries(
      Object.entries((await importOriginal()) as object).map(([name, value]: [string, unknown]) => [
        name,
        typeof value === "function" ? vi.fn(value as () => unknown) : value,
      ]),
    ),
}));
vi.mock("@/features/repo-content/infrastructure/documents", counted);
vi.mock("@/features/repo-content/application/ports/app-settings", counted);
vi.mock("@/features/inbox/application/ports/waiting", counted);
vi.mock("@/features/trends/application/ports/queue-backfill", counted);
vi.mock("@/features/usage/application/ports/record-event", counted);

const postgres = setupPostgres();
let world: SyncWorld;
beforeEach(async () => {
  world = await startSyncWorld(postgres);
  vi.clearAllMocks();
});

const PROBES = ["repository", "issue_list", "release_list", "milestone_list"];
const ROADMAP = { "ROADMAP.md": "# Plan" };
/** As GitHub writes a time. */
const at = (ms: number) =>
  ago(ms)
    .toISOString()
    .replace(/\.\d+Z$/, "Z");
/** All is read and has its validator, and the next sync is due. The first sync leaves one out. */
async function syncOnce(): Promise<void> {
  await world.run();
  await world.run(SHARED);
  world.requests();
  await world.makeDue();
  vi.clearAllMocks();
}
const push = (files: Record<string, string | null>) =>
  world.control.push({ repository: world.repositoryOf(), files, at: at(0) });
const probes = () => world.control.requests({}).filter(({ kind }) => PROBES.includes(String(kind)));

function expectBetween(time: Date | null, start: number, end: number): void {
  // The database has a clock of its own.
  expect(present(time).getTime()).toBeGreaterThanOrEqual(start - 100);
  expect(present(time).getTime()).toBeLessThanOrEqual(end + 100);
}

describe("a sync", () => {
  test("stores all parts", async () => {
    const [opened, pushed] = [at(3 * HOUR), at(2 * HOUR)];
    world.content({
      items: [
        { title: "Bug", createdAt: opened },
        { title: "Draft", kind: "pull", draft: true, createdAt: opened },
      ],
      releases: [{ tag: "v1", body: "First", createdAt: opened }],
      milestones: [{ title: "Beta" }],
      files: { ".devboard.yml": "status: maintained", "docs/product/prd.md": "# Product" },
      commits: 7,
    });
    const facts = { stars: 5, forks: 2, description: "An app", topics: ["tool"] };
    world.control.updateRepository({ id: world.repositoryOf(), pushedAt: pushed, ...facts });

    await world.run();

    expect(await world.row()).toMatchObject({
      ...facts,
      ...{ commits: 7, openIssues: 1, lastCommitAt: new Date(pushed) },
      ...{ consecutiveFailures: 0, lastErrorCode: null },
    });
    expect(await world.items()).toMatchObject([
      { kind: "issue", number: 1, title: "Bug", state: "open", openedAt: new Date(opened) },
      { kind: "pull_request", number: 2, isDraft: true },
    ]);
    const { owner } = world;
    expect(await owner.select().from(githubUsers)).toHaveLength(1);
    expect(await owner.select().from(releases)).toMatchObject([
      { tag: "v1", notesSource: "First" },
    ]);
    expect(await owner.select().from(milestones)).toMatchObject([{ title: "Beta" }]);
    const paths = (await owner.select().from(repoDocuments)).map(({ path }) => path);
    expect(paths.toSorted()).toEqual([".devboard.yml", "docs/product/prd.md"]);
    const names = ["issues", "milestones", "releases", "repository"];
    expect(Object.keys(await world.validators()).toSorted()).toEqual(names);
  });

  test("last_synced_at is the start time", async () => {
    world.control.addFault({
      match: { kind: "release_list" },
      effect: { type: "delay", ms: 700 },
    });
    const before = Date.now();
    await world.run();
    const { lastSyncedAt, lastAttemptAt } = await world.row();
    expectBetween(lastSyncedAt, before, Date.now() - 700);
    expect(lastAttemptAt).toEqual(lastSyncedAt);
  });

  test("the start time is taken before the first request whose answer is stored", async () => {
    let first = Infinity;
    const gateway = world.watched({ asked: () => void (first = Math.min(first, Date.now())) });
    await world.run(SCHEDULED, { gateway });
    expect(present((await world.row()).lastSyncedAt).getTime()).toBeLessThanOrEqual(first);
  });

  test("one bad file does not stop the sync", async () => {
    const files = { "package.json": "{ broken", "docs/roadmap.md": "x".repeat(1_100_000) };
    world.content({ files: { ...files, ...ROADMAP }, commits: 1 });
    await world.run();
    const rows = await world.owner.select().from(repoDocuments);
    const codes = Object.fromEntries(rows.map(({ path, warningCode }) => [path, warningCode]));
    expect(codes["ROADMAP.md"]).toBeNull();
    expect(codes["package.json"]).not.toBeNull();
    expect(codes["docs/roadmap.md"]).toBe("too_large");
    expect((await world.row()).lastSyncedAt).not.toBeNull();
  });

  test("the second sync sends the stored validators", async () => {
    world.content({ items: [{ title: "Bug" }], releases: [{ tag: "v1" }], commits: 1 });
    await syncOnce();
    await world.run();
    expect(probes().map(({ isConditional }) => isConditional)).toEqual([true, true, true, true]);
    expect(world.requests()).toEqual(PROBES);
  });

  test("a read without a validator leaves none stored", async () => {
    // A full page has none, because a change behind it could stay unseen.
    const many = (length: number) =>
      Array.from({ length }, (_, index) => ({ title: `Step ${index}` }));
    world.content({ milestones: many(3) });
    await syncOnce();
    expect((await world.validators()).milestones?.etag).not.toBeNull();
    world.content({ milestones: many(100) });
    await world.run();
    expect((await world.validators()).milestones).toEqual({ etag: null, lastModified: null });
  });

  test("a renamed repository gets its new name", async () => {
    world.content({ items: [{ title: "Bug" }], commits: 1 });
    await syncOnce();
    world.control.updateRepository({
      ...{ id: world.repositoryOf(), name: "renamed", updatedAt: at(0) },
    });
    world.content({ items: [{ title: "Bug", number: 1, updatedAt: at(0) }], commits: 1 });
    const names: (string | undefined)[] = [];
    const gateway = world.watched({
      asked: (_name, { repository }) => names.push(repository?.name),
    });
    await world.run(SCHEDULED, { gateway });
    expect(await world.row()).toMatchObject({ name: "renamed", consecutiveFailures: 0 });
    // GitHub would send every further request on, and each of them costs another one.
    expect(names.length).toBeGreaterThan(3);
    expect(new Set(names.slice(1))).toEqual(new Set(["renamed"]));
    expect((await world.items())[0]?.url).toBe("https://github.com/demo-owner/renamed/issues/1");
  });
});

const REPOSITORY = "GET /repos/{owner}/{repo}";

const startRun = (kind: "refresh_app" | "import") =>
  writeWithLock(world.app, LOCK, (transaction) =>
    startSyncRun(transaction, { kind, appIds: [world.appIdOf()] }),
  );

describe("the requests of the first sync", () => {
  test("one query reads the branch and the items, and a roadmap file saves the milestones", async () => {
    world.content({ items: [{ title: "Bug" }], commits: 3, files: ROADMAP });
    await world.run(SHARED);
    expect(world.requests()).toEqual(["repository", "release_list", "FirstSync", "blob"]);
  });

  test("when it is behind the push that the probe saw, the validator of the repository is not kept", async () => {
    world.content({ files: ROADMAP, commits: 1 });
    push({ "ROADMAP.md": "# New" });
    const gateway = world.watched({
      asked: (name) => {
        if (name === "FirstSync") {
          world.control.updateRepository({ id: world.repositoryOf(), pushedAt: at(HOUR) });
        }
      },
    });
    await world.run(SHARED, { gateway });
    expect((await world.validators()).repository).toEqual({ etag: null, lastModified: null });
  });

  test("the milestones come after it, and then the ID of the repository is checked again", async () => {
    world.content({ milestones: [{ title: "Beta" }] });
    await world.run(SHARED);
    expect(world.requests()).toEqual([
      ...["repository", "release_list", "FirstSync", "milestone_list", "Repository"],
    ]);
  });
});

describe("the first sync does not ask for the item that changed last", () => {
  test("so it has no validator for it, and the next sync finds what has changed", async () => {
    world.content({ items: [{ title: "Bug", createdAt: at(HOUR) }], files: ROADMAP });
    await world.run(SHARED);
    const validators = await world.validators();
    expect(validators.issues).toEqual({ etag: null, lastModified: null });
    expect(validators.repository?.etag).toEqual(expect.any(String));
    expect(validators.releases?.etag).toEqual(expect.any(String));

    world.requests();
    world.content({ items: [{ title: "Bug 2", createdAt: at(HOUR), updatedAt: at(0) }] });
    await world.run(SHARED);
    expect(world.requests()).toContain("Issues");
    expect(await world.items()).toMatchObject([{ title: "Bug 2" }]);
    expect((await world.validators()).issues?.etag).toEqual(expect.any(String));
  });
});

describe("what is read again", () => {
  /** GitHub's answer to one query, with other values for these fields of the repository. */
  const withFields = (query: string, fields: object) =>
    world.watched({
      answered: (name, answer) => {
        if (name !== query) return answer;
        const { repository } = answer as { repository: object };
        return { repository: { ...repository, ...fields } };
      },
    });
  const withBranch = (fields: object) => withFields("DefaultBranch", fields);

  test("the last commit, the numbers and the file IDs come from one read, only when the repository or the issues have changed", async () => {
    world.content({ items: [{ title: "Bug" }], commits: 3, files: ROADMAP });
    await syncOnce();
    await world.run();
    // The roadmap comes from a file, so nobody asks for milestones.
    expect(world.requests()).toEqual(PROBES.slice(0, 3));

    await world.makeDue();
    world.content({ items: [{ title: "Bug" }, { title: "Two", updatedAt: at(0) }] });
    await world.run();
    expect(world.requests().filter((name) => name === "DefaultBranch")).toHaveLength(1);
    expect((await world.row()).openIssues).toBe(2);

    // The probe of the repository says "not changed", because no number of it is another one.
    await world.makeDue();
    world.content({ items: [{ title: "Bug" }, { title: "Two again", updatedAt: at(0) }] });
    await world.run(SCHEDULED, {
      gateway: world.watched({
        answered: (name, answer) => (name === REPOSITORY ? { isChanged: false } : answer),
      }),
    });
    expect(world.requests().filter((name) => name === "DefaultBranch")).toHaveLength(1);

    await world.makeDue();
    push({ "ROADMAP.md": "# New" });
    await world.run();
    const afterPush = world.requests();
    expect(afterPush.filter((name) => name === "DefaultBranch")).toHaveLength(1);
    expect(afterPush).toContain("blob");
    expect(afterPush).not.toContain("Issues");
    expect((await world.row()).commits).toBe(4);
  });

  test("only a sync without a changed issue asks once more whose answers it has", async () => {
    const items = [{ title: "Bug", number: 1, createdAt: at(HOUR), updatedAt: at(HOUR) }];
    const versions = [{ tag: "v1", createdAt: at(HOUR) }];
    world.content({ items, commits: 1, releases: versions, milestones: [{ title: "Beta" }] });
    await syncOnce();
    const queries = async () => {
      await world.run();
      const sent = world.requests().filter((name) => !PROBES.includes(String(name)));
      await world.makeDue();
      return sent;
    };
    expect(await queries()).toEqual([]);

    world.content({ releases: [...versions, { tag: "v2" }] });
    expect(await queries()).toEqual(["Repository"]);

    push({ "README.md": "# New" });
    const afterPush = await queries();
    expect(afterPush.filter((name) => name === "Repository")).toHaveLength(1);

    world.content({ items: [{ title: "Bug 2", number: 1, updatedAt: at(0) }] });
    const afterIssue = await queries();
    expect(afterIssue).toContain("Issues");
    expect(afterIssue).not.toContain("Repository");
  });

  test("a sync in which every answer was 304 prepares and stores the documents too", async () => {
    world.content({ files: ROADMAP, commits: 1 });
    await syncOnce();
    await world.owner.update(repoDocuments).set({ rendererVersion: 0, html: "<p>old</p>" });
    await world.run();
    expect(world.requests()).toEqual(PROBES.slice(0, 3));
    expect(vi.mocked(prepareDocuments).mock.calls[0]?.[2]).toMatchObject({ branch: null });
    expect(storeDocuments).toHaveBeenCalledTimes(1);
    const [document] = await world.owner.select().from(repoDocuments);
    expect(document?.html).toContain("Plan");
  });

  test("a first milestone and a closed issue are noticed without a push", async () => {
    world.content({ items: [{ title: "Bug" }] });
    await syncOnce();
    world.content({ milestones: [{ number: 1, title: "Beta" }] });
    await world.run();
    expect(await world.owner.select().from(milestones)).toMatchObject([{ progress: 0 }]);

    await world.makeDue();
    world.requests();
    world.content({
      items: [{ title: "Bug", state: "closed", milestone: 1, updatedAt: at(0) }],
    });
    await world.run();
    // The issue changed, so an answer "not changed" would not be believed.
    const [asked] = world.control.requests({ kind: "milestone_list" });
    expect(asked?.isConditional).toBe(false);
    expect(await world.owner.select().from(milestones)).toMatchObject([{ progress: 100 }]);
  });

  test("an app with a roadmap file needs no milestones, until the file is gone", async () => {
    world.content({ files: ROADMAP, commits: 1, milestones: [{ title: "Beta" }] });
    await syncOnce();
    expect(await world.owner.select().from(milestones)).toEqual([]);
    push({ "ROADMAP.md": null });
    await world.run();
    expect(await world.owner.select().from(milestones)).toHaveLength(1);
  });

  test("when GraphQL is behind the push that the probe saw, the validator of the repository is not kept, and the next sync finds the commit", async () => {
    world.content({ files: ROADMAP, commits: 1 });
    await syncOnce();
    push({ "ROADMAP.md": "# New" });
    for (const pushedAt of [ago(HOUR), null]) {
      const gateway = withBranch({ commits: 1, pushedAt });
      await world.run(SCHEDULED, { gateway });
      expect((await world.validators()).repository).toEqual({ etag: null, lastModified: null });
      expect((await world.row()).commits).toBe(1);
      await world.makeDue();
    }
    await world.run();
    expect((await world.row()).commits).toBe(2);
    expect((await world.validators()).repository?.etag).not.toBeNull();
  });

  test("a push to another branch keeps the validator", async () => {
    world.content({ files: ROADMAP, commits: 1 });
    await syncOnce();
    const before = (await world.validators()).repository?.etag;
    const { lastCommitAt } = await world.row();
    push({});
    const gateway = withBranch({ lastCommit: { sha: "a".repeat(40), at: lastCommitAt } });
    await world.run(SCHEDULED, { gateway });
    const after = (await world.validators()).repository?.etag;
    expect(after).toEqual(expect.any(String));
    expect(after).not.toBe(before);
  });

  test("when GraphQL is behind the newest item that the probe saw, the validator of the issues stays the old one", async () => {
    world.content({ items: [{ title: "Bug", updatedAt: at(HOUR) }] });
    await syncOnce();
    world.content({ items: [{ title: "New", number: 1, updatedAt: at(0) }] });
    const before = await world.validators();
    const gateway = withFields("Issues", { items: { nodes: [], next: null } });
    await world.run(SCHEDULED, { gateway });
    expect((await world.validators()).issues).toEqual(before.issues);
    await world.makeDue();
    await world.run();
    expect(await world.items()).toMatchObject([{ title: "New" }]);
  });
});

describe("the items", () => {
  /** Runs a sync and gives the filters of its queries for issues, or the name of the query for all open ones. */
  async function askedSince(): Promise<unknown[]> {
    const filters: unknown[] = [];
    const gateway = world.watched({
      asked: (name, request) => {
        if (name === "FirstSync") filters.push(name);
        if (name === "Issues" && "variables" in request) filters.push(request.variables?.filter);
      },
    });
    await world.run(SHARED, { gateway });
    return filters;
  }
  const comment = () =>
    world.control.addComment({
      ...{ repository: world.repositoryOf(), number: 1, author: "demo-owner", body: "Hello" },
    });

  test("items are read from last_synced_at minus 10 minutes, and all open items when it is empty", async () => {
    world.content({ items: [{ title: "Bug", createdAt: at(HOUR) }] });
    expect(await askedSince()).toEqual(["FirstSync"]);
    expect(await world.items()).toHaveLength(1);
    const limit = present((await world.row()).lastSyncedAt).getTime() - 10 * MINUTE;
    comment();
    const since = new Date(limit).toISOString().replace(/\.\d+Z$/, "Z");
    expect(await askedSince()).toEqual([{ states: ["OPEN", "CLOSED"], since }]);
  });

  test("an item that changes during a sync is found by the next one", async () => {
    world.content({ items: [{ title: "Bug", createdAt: at(HOUR) }] });
    await world.run(SHARED);
    const title = "Changed meanwhile";
    comment();
    const gateway = world.interruptedAt("PullRequests", () =>
      world.control.putItem({ repository: world.repositoryOf(), number: 1, title }),
    );
    await world.run(SHARED, { gateway });
    expect(await world.items()).toMatchObject([{ title: "Bug" }]);
    await world.run(SHARED);
    expect(await world.items()).toMatchObject([{ title }]);
  });

  test("a last_synced_at after the start of the sync gives no limit: all open items are read, and missing ones by their number", async () => {
    world.content({ items: [{ title: "One" }, { title: "Two" }] });
    await world.run(SHARED);
    await world.setApp({ lastSyncedAt: ago(-5 * HOUR) });
    world.content({ items: [{ title: "Two", number: 2, updatedAt: at(0) }] });
    world.requests();
    expect(await askedSince()).toEqual([{ states: ["OPEN"] }]);
    expect(world.requests()).toContain("Issue");
    expect(await world.items()).toMatchObject([{ number: 2 }]);
    expectBetween((await world.row()).lastSyncedAt, Date.now() - MINUTE, Date.now());
  });

  test("an app with 500 open items syncs in under 30 s", { timeout: 60_000 }, async () => {
    const items = Array.from({ length: 500 }, (_, index) => ({
      ...{ title: `Item ${index}`, comments: [{ author: "demo-contributor" }] },
      kind: index % 4 === 0 ? ("pull" as const) : ("issue" as const),
    }));
    world.content({ items, files: ROADMAP, commits: 1 });
    await startRun("refresh_app");
    const started = performance.now();
    await world.run(SHARED, { priority: "manual" });
    const seconds = (performance.now() - started) / 1_000;
    expect(await world.owner.$count(activityItems)).toBe(500);
    expect(seconds).toBeLessThan(30);
    expect(await world.runItems()).toMatchObject([{ run: "completed", status: "succeeded" }]);
  });
});

describe("the daily full pass", () => {
  test("the daily full pass ignores validators", async () => {
    await syncOnce();
    await world.makeDue({ lastFullSyncAt: ago(DAY + MINUTE) });
    await world.run();
    expect(probes().map(({ isConditional }) => isConditional)).toEqual([
      ...[false, false, false, false],
    ]);
  });

  test("the daily full pass ignores the limit too, and reads missing open items by number", async () => {
    const old = { createdAt: at(9 * HOUR), updatedAt: at(9 * HOUR) };
    const first = { title: "Kept", kind: "pull", number: 1, ...old } as const;
    const second = { title: "Closed", number: 2, ...old };
    world.content({
      items: [
        first,
        second,
        { title: "Deleted", number: 3, ...old },
        { title: "Gone too", kind: "pull", number: 4, ...old },
      ],
    });
    await syncOnce();
    // GitHub changes no `updated_at` here, so nothing else would find any of it.
    const answered = at(8 * HOUR);
    const reviews = [{ author: "demo-owner", at: answered }];
    world.content({
      items: [
        { ...first, reviews },
        { ...second, state: "closed" },
      ],
    });
    await world.makeDue({ lastFullSyncAt: ago(DAY + MINUTE) });
    await world.run();
    const byNumber = world.requests().filter((name) => name === "Issue" || name === "PullRequest");
    expect(byNumber.toSorted()).toEqual(["Issue", "Issue", "PullRequest"]);
    expect(await world.items()).toMatchObject([
      { number: 1, state: "open" },
      { number: 2, state: "closed" },
    ]);
    const { observations } = present(vi.mocked(storeWaitingState).mock.lastCall)[1];
    expect(observations).toContainEqual(
      expect.objectContaining({ number: 1, firstOwnerResponseAt: new Date(answered) }),
    );
  });

  test("24 hours after last_full_sync_at, the start of the last full pass, the next scheduled sync is a full pass", async () => {
    await world.run();
    const first = await world.row();
    expect(first.lastFullSyncAt).toEqual(first.lastSyncedAt);

    const recent = ago(DAY - MINUTE);
    await world.makeDue({ lastFullSyncAt: recent });
    await world.run();
    expect((await world.row()).lastFullSyncAt).toEqual(recent);

    // Another sync is none, however late it is.
    const old = ago(DAY + MINUTE);
    await world.makeDue({ lastFullSyncAt: old });
    await world.run(SHARED);
    expect((await world.row()).lastFullSyncAt).toEqual(old);

    await world.makeDue({ lastFullSyncAt: old });
    await world.run();
    const last = await world.row();
    expect(last.lastFullSyncAt).toEqual(last.lastSyncedAt);
  });

  test("a full pass in the future, from before the clock was set back, does not count", async () => {
    await world.makeDue({ lastFullSyncAt: ago(-5 * HOUR) });
    await world.run();
    expectBetween((await world.row()).lastFullSyncAt, Date.now() - MINUTE, Date.now());
  });

  test("the daily full pass calls trends/queue-backfill", async () => {
    const appId = world.appIdOf();
    await world.run();
    expect(queueStarBackfill).toHaveBeenCalledExactlyOnceWith(expect.anything(), { appId });
    await world.makeDue();
    await world.run();
    expect(queueStarBackfill).toHaveBeenCalledTimes(1);
  });
});

describe("the start of the trends", () => {
  const repository = "GET /repos/{owner}/{repo}";
  const backfills = () => world.owner.select().from(starBackfills);
  const jobs = async () => (await world.queued(JOBS.starBackfill.queue)).map(({ data }) => data);
  const starsAre = (stars: number) =>
    world.control.updateRepository({ id: world.repositoryOf(), stars });
  const expectOnce = async (stars: number) => {
    const appId = world.appIdOf();
    expect(await backfills()).toMatchObject([{ appId, status: "pending", totalAtStart: stars }]);
    expect(await world.owner.select().from(metricSnapshots)).toMatchObject([{ appId, stars }]);
    expect(await jobs()).toEqual([{ appId }]);
  };

  test("only the first sync writes the star total, the snapshot and the job", async () => {
    starsAre(5);
    await world.run();
    await expectOnce(5);
    starsAre(9);
    await world.makeDue();
    await world.run();
    await world.run(SHARED);
    expect((await world.row()).stars).toBe(9);
    await expectOnce(5);
  });

  test("two first syncs that overlap write it once", async () => {
    starsAre(5);
    const gateway = world.interruptedAt(repository, () => world.run(SHARED));
    await world.run(SCHEDULED, { gateway });
    await expectOnce(5);
  });

  test("a first sync that is discarded or fails leaves it to the next one", async () => {
    starsAre(5);
    const visible = { visibility: "visible", hiddenAt: null } as const;
    const hide = () => world.setApp({ visibility: "hidden", hiddenAt: new Date() });
    await world.run(SCHEDULED, { gateway: world.interruptedAt(repository, hide) });
    await world.setApp(visible);
    // This one ends in its transaction, after the trends would have been written.
    vi.mocked(queueStarBackfill).mockRejectedValueOnce(new Error("killed"));
    await world.run();
    expect([await backfills(), await jobs()]).toEqual([[], []]);
    expect(await world.owner.select().from(metricSnapshots)).toEqual([]);
    await world.makeDue();
    await world.run();
    await expectOnce(5);
  });
});

test("the trends wait for a star total, and a day has one snapshot", async () => {
  const appId = world.appIdOf();
  const gone = "00000000-0000-7000-8000-000000000000";
  const day = "2026-01-02";
  const jobs = { send: vi.fn() };
  const { dataGeneration: generation } = await readInstanceState(world.app);
  const answers = await writeWithLock(world.app, { lock: "key share", generation }, async (tx) => [
    await startTrends(tx, { appId, jobs }),
    await startTrends(tx, { appId: gone, jobs }),
    await writeSnapshot(tx, { appId: gone, day }),
    await writeSnapshot(tx, { appId, day }),
    await writeSnapshot(tx, { appId, day }),
  ]);
  expect(answers).toMatchObject({ value: [false, false, false, true, false] });
  expect(jobs.send).not.toHaveBeenCalled();
});

describe("other features", () => {
  test("documents, waiting items and events are called through their ports", async () => {
    const readyAt = at(HOUR);
    const pull = {
      title: "Fix",
      kind: "pull" as const,
      createdAt: at(3 * HOUR),
      draftChanges: [
        { at: at(2 * HOUR), draft: true },
        { at: readyAt, draft: false },
      ],
    };
    world.content({ items: [pull], files: ROADMAP, commits: 1 });
    await world.run();
    expect(prepareDocuments).toHaveBeenCalledTimes(1);
    expect(storeDocuments).toHaveBeenCalledTimes(1);
    const none = { firstOwnerResponseAt: null, earlierItemsOfAuthor: null };
    expect(storeWaitingState).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      appId: world.appIdOf(),
      observations: [{ kind: "pull_request", number: 1, readyAt: new Date(readyAt), ...none }],
    });
    expect(recordUsageEvent).toHaveBeenCalledTimes(1);
  });

  test("the settings of .devboard.yml are applied through their port right after the documents, in the same transaction, at every stored sync", async () => {
    world.content({ files: { ".devboard.yml": "status: maintained" }, commits: 1 });
    await world.run();
    // Then nothing changes, and then the file is gone.
    await world.makeDue();
    await world.run();
    await world.makeDue();
    push({ ".devboard.yml": null });
    await world.run();

    const [stored, applied] = [vi.mocked(storeDocuments).mock, vi.mocked(applyAppSettings).mock];
    expect(applied.calls).toHaveLength(3);
    applied.calls.forEach(([transaction, input], index) => {
      expect(transaction).toBe(stored.calls[index]?.[0]);
      expect(input).toEqual({ appId: world.appIdOf() });
      const storedAs = present(stored.invocationCallOrder[index]);
      expect(applied.invocationCallOrder[index]).toBe(storedAs + 1);
    });
  });

  test("a sync that found changes queues app-enrich", async () => {
    const queued = () => world.queued(JOBS.appEnrich.queue);
    await syncOnce();
    expect(await queued()).toMatchObject([{ data: { appId: world.appIdOf() } }]);
    await world.owner.execute(sql`delete from pgboss.job where name = 'app-enrich'`);
    await world.run();
    expect(await queued()).toEqual([]);
    await world.makeDue();
    world.content({ releases: [{ tag: "v2" }] });
    await world.run();
    expect(await queued()).toHaveLength(1);
  });
});

describe("the queues", () => {
  /** Runs one job and gives the purposes of all its requests. */
  async function payersOf(...[name, options]: Parameters<SyncWorld["run"]>): Promise<string[]> {
    const found = new Set<string>();
    const gateway = world.watched({ asked: (_name, { purpose }) => found.add(purpose) });
    await world.run(name, { ...options, gateway });
    return [...found];
  }
  const send = (priority: "webhook" | "manual" | "import") =>
    writeWithLock(world.app, LOCK, (transaction) =>
      world.jobs.send(transaction, JOBS.appSync, { appId: world.appIdOf() }, { priority }),
    );

  test("both sync queues run the same handler", async () => {
    expect(world.handlers.map(({ job }) => job.queue).toSorted()).toEqual([SHARED, SCHEDULED]);
    world.content({ items: [{ title: "Bug" }] });
    await world.run(SHARED);
    expect(await world.items()).toMatchObject([{ title: "Bug" }]);
    await world.owner.delete(activityItems);
    await world.makeDue({ lastFullSyncAt: null });
    await world.run(SCHEDULED);
    expect(await world.items()).toMatchObject([{ title: "Bug" }]);
  });

  test("a scheduled job whose app is no longer due ends without a request, and a job in app-sync runs also if the app is not due", async () => {
    await world.setApp({ nextSyncAt: ago(-5 * MINUTE) });
    await world.run(SCHEDULED);
    expect(world.requests()).toEqual([]);
    expect(await world.runItems()).toEqual([]);
    expect((await world.row()).lastSyncedAt).toBeNull();
    await world.run(SHARED);
    expect((await world.row()).lastSyncedAt).not.toBeNull();
  });

  test("nothing is asked for an app that is hidden or gone", async () => {
    await world.setApp({ visibility: "hidden", hiddenAt: new Date() });
    await world.run(SHARED);
    await world.run(SCHEDULED);
    await world.owner.delete(apps).where(eq(apps.id, world.appIdOf()));
    await world.run(SHARED);
    await world.run(SCHEDULED);
    expect(world.requests()).toEqual([]);
    expect(await world.events()).toEqual([]);
  });

  test("a job in app-sync with a waiting item of a run counts as manual or import, by the kind of the run", async () => {
    for (const [kind, trigger] of [
      ["refresh_app", "manual"],
      ["import", "import"],
    ] as const) {
      await startRun(kind);
      // Also if the job itself says less.
      expect(await payersOf(SHARED, { priority: "webhook" })).toEqual([trigger]);
      expect((await world.events()).at(-1)).toMatchObject({ fields: { trigger } });
    }
    expect(await world.runItems()).toMatchObject([
      { trigger: "manual", run: "completed", status: "succeeded" },
      { trigger: "import", run: "completed", status: "succeeded" },
    ]);
  });

  test("a scheduled sync pays from its own share", async () => {
    expect(await payersOf(SCHEDULED)).toEqual(["scheduled"]);
    expect(await world.events()).toMatchObject([{ fields: { trigger: "scheduled" } }]);
  });

  test("a job without a run pays by its priority, also by one that was raised while it waited", async () => {
    expect(await payersOf(SHARED)).toEqual(["webhook"]);
    expect(await payersOf(SHARED, { priority: "webhook" })).toEqual(["webhook"]);
    expect(await payersOf(SHARED, { priority: "manual" })).toEqual(["manual"]);
    await send("webhook");
    await send("manual");
    // The last request joins with less.
    expect(await payersOf(SHARED, { priority: "webhook" })).toEqual(["manual"]);
  });

  test("a job whose row is gone pays as little as one without a priority", async () => {
    const [shared] = world.handlers.filter(({ job }) => job.queue === SHARED);
    const { signal } = new AbortController();
    const jobId = crypto.randomUUID();
    await present(shared).run({ appId: world.appIdOf() }, { jobId, signal, write: writeWithLock });
    expect(await world.events()).toMatchObject([{ fields: { trigger: "webhook" } }]);
    expect(world.lines.some(({ purpose }) => purpose === "webhook")).toBe(true);
  });

  test("an app that became visible again is synced as a manual refresh, in the transaction of the change", async () => {
    const appId = world.appIdOf();
    const show = () =>
      writeWithLock(world.app, LOCK, async (transaction) => {
        await transaction.update(apps).set({ hiddenAt: null }).where(eq(apps.id, appId));
        return queueAppSync(transaction, { appId, jobs: world.jobs });
      });
    const undone = writeWithLock(world.app, LOCK, async (transaction) => {
      await queueAppSync(transaction, { appId, jobs: world.jobs });
      throw new Error("The change failed");
    });
    await expect(undone).rejects.toThrow("The change failed");
    expect(await world.queued(SHARED)).toEqual([]);

    expect(await show()).toEqual({ outcome: "written", value: true });
    // The job that waits serves this one too.
    expect(await show()).toEqual({ outcome: "written", value: false });
    expect(await payersOf(SHARED, { priority: "webhook" })).toEqual(["manual"]);
  });

  test("a refresh of an app with 5 failures runs at once and sets the count to 0", async () => {
    const values = { consecutiveFailures: 5, lastErrorCode: "github_error" } as const;
    await world.setApp({ ...values, nextSyncAt: ago(-5 * MINUTE) });
    await startRun("refresh_app");
    await world.run(SHARED, { priority: "manual" });
    const row = await world.row();
    expect(row).toMatchObject({ consecutiveFailures: 0, lastErrorCode: null });
    expect(row.lastSyncedAt).not.toBeNull();
    expect(await world.runItems()).toMatchObject([{ run: "completed", status: "succeeded" }]);
  });

  test("an app with 3 failures in a row gets one attempt for each request", async () => {
    const chances = async () => {
      const found = new Set<unknown>();
      const gateway = world.watched({ asked: (_name, { mayRetry }) => found.add(mayRetry) });
      await world.run(SHARED, { gateway });
      return [...found];
    };
    // The query of the first sync has one attempt anyway.
    await syncOnce();
    await world.setApp({ consecutiveFailures: 2 });
    expect(await chances()).toEqual([true]);
    await world.setApp({ consecutiveFailures: 3 });
    expect(await chances()).toEqual([false]);
  });
});
