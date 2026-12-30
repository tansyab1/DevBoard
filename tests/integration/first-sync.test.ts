import { beforeEach, describe, expect, test, vi } from "vitest";
import { ago, HOUR, SHARED, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { setupPostgres } from "./support/postgres";

const postgres = setupPostgres();
let world: SyncWorld;
beforeEach(async () => {
  world = await startSyncWorld(postgres);
});

const ROADMAP = { "ROADMAP.md": "# Plan" };
/** As GitHub writes a time. */
const at = (ms: number) =>
  ago(ms)
    .toISOString()
    .replace(/\.\d+Z$/, "Z");
const push = (files: Record<string, string | null>) =>
  world.control.push({ repository: world.repositoryOf(), files, at: at(0) });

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

type Effect = Parameters<SyncWorld["control"]["addFault"]>[0]["effect"];
const LOST: Effect = { type: "disconnect" };
const status = (code: number): Effect => ({ type: "answer", status: code });

/** The query of the app, which comes before those of the outage test, fails this often. */
const FAILED_THREE_TIMES = "FirstSync FirstSync FirstSync";
describe.each([
  { healthy: 0, outageTest: "rate_limit" },
  // The first of the two answers decides, and can come before the other one is sent.
  { healthy: 4, outageTest: "FirstSync( FirstSync)?" },
])("a first query that fails, with $healthy healthy apps", ({ healthy, outageTest }) => {
  beforeEach(async () => {
    world = await startSyncWorld(postgres, healthy + 1);
    for (let index = 1; index <= healthy; index++) {
      await world.setApp({ lastSyncedAt: ago(HOUR) }, index);
    }
    world.content({ items: [{ title: "Bug" }], files: ROADMAP, commits: 1 });
  });
  /** The requests after the repository and its releases, and before the file. */
  const run = async (effect: Effect, times: number) => {
    world.control.addFault({ match: { kind: "graphql" }, effect, times });
    await world.run(SHARED);
    const others = ["repository", "release_list", "blob"];
    const requests = world.requests().filter((name) => !others.includes(String(name)));
    return requests.join(" ");
  };

  const IN_PARTS = `${FAILED_THREE_TIMES} ${outageTest} DefaultBranch Issues PullRequests`;
  test.each<[string, Effect, times: number, requests: string]>([
    ["one lost connection", LOST, 1, "FirstSync FirstSync"],
    ["two lost connections", LOST, 2, FAILED_THREE_TIMES],
    ["one 502", status(502), 1, "FirstSync FirstSync"],
    ["two times 503", status(503), 2, FAILED_THREE_TIMES],
    ["one 504", status(504), 1, "FirstSync FirstSync"],
    ["502 for this app only", status(502), 3, IN_PARTS],
    ["504 for this app only", status(504), 3, IN_PARTS],
  ])("%s, and the app syncs without a failure", async (_, effect, times, requests) => {
    expect(await run(effect, times)).toMatch(new RegExp(`^${requests}$`));
    expect(await world.items()).toMatchObject([{ title: "Bug" }]);
    expect(await world.row()).toMatchObject({ consecutiveFailures: 0, lastErrorCode: null });
    expect(await world.pauses()).toEqual([]);
  });

  test.each<[string, Effect]>([
    ["a lost connection", LOST],
    ["503", status(503)],
  ])("%s for this app only is a failure of it, once the test got an answer", async (_, effect) => {
    const requests = new RegExp(`^${FAILED_THREE_TIMES} ${outageTest}$`);
    expect(await run(effect, 3)).toMatch(requests);
    expect(await world.row()).toMatchObject({ lastSyncedAt: null, consecutiveFailures: 1 });
    expect(await world.pauses()).toEqual([]);
  });

  test.each<[string, Effect]>([
    ["a lost connection", LOST],
    ["502", status(502)],
    ["504", status(504)],
  ])("%s for all apps pauses all sync, and is no failure of the app", async (_, effect) => {
    world.control.addFault({ match: { kind: "rate_limit" }, effect });
    const requests = await run(effect, 99);
    expect(requests).toMatch(new RegExp(`^${FAILED_THREE_TIMES} ${outageTest}`));
    expect(requests).not.toContain("DefaultBranch");
    expect(await world.row()).toMatchObject({ lastSyncedAt: null, consecutiveFailures: 0 });
    await vi.waitFor(async () => expect(await world.pauses()).toHaveLength(1));
  });
});

test("a short glitch during the import of many apps pauses nothing", async () => {
  const COUNT = 10;
  world = await startSyncWorld(postgres, COUNT);
  // One lost connection for each app.
  world.control.addFault({ match: { kind: "graphql" }, effect: LOST, times: COUNT });
  await Promise.all(Array.from({ length: COUNT }, (_, index) => world.run(SHARED, { index })));
  for (let index = 0; index < COUNT; index++) {
    expect(await world.row(index)).toMatchObject({
      ...{ lastSyncedAt: expect.any(Date) as Date, consecutiveFailures: 0 },
    });
  }
  expect(await world.pauses()).toEqual([]);
  expect(world.requests()).not.toContain("rate_limit");
});
