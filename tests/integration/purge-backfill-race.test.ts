import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { purgeApp } from "@/features/portfolio/application/purge";
import { apps, excludedRepositories, starBackfills, starHistoryDays } from "@/platform/db/schema";
import { deleteWithLock } from "@/platform/db/instance-lock";
import type { GithubGateway, RestRequest } from "@/platform/github/gateway";
import { logger } from "@/platform/logging";
import {
  backendOf,
  deleteEverything,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import { setupPostgres } from "./support/postgres";
import {
  COUNT,
  daysOfAges,
  HISTORY,
  startStarWorld,
  type StarWorld,
} from "./support/star-backfill";

/* R-008, "Work in progress cannot bring data back", and ADR-0007, for the real `star-backfill`. */

const DAYS = daysOfAges({ 1: 20, 2: 7, 40: 30, 230: 13, 300: 25 });

const postgres = setupPostgres();
let world: StarWorld;
beforeEach(async () => {
  vi.spyOn(logger, "audit").mockImplementation(() => {});
  world = await startStarWorld(postgres);
  await world.imported(DAYS);
});

const hide = () => world.setApp({ visibility: "hidden", hiddenAt: new Date() });
const purge = () =>
  purgeApp(
    { appId: world.appIdOf(), requestId: "" },
    { db: world.app, checkOwner: () => Promise.resolve() },
  );
const hideAndPurge = async () => {
  await hide();
  await purge();
};
const expectPurged = async () => {
  for (const table of [apps, starBackfills, starHistoryDays])
    expect(await world.owner.select().from(table)).toEqual([]);
  expect(await world.owner.select().from(excludedRepositories)).toMatchObject([
    { githubRepoId: world.repositoryOf() },
  ]);
};

describe("a purge", () => {
  test.each([
    ["a page", HISTORY],
    ["the ID of the repository", "Repository"],
    ["the count", COUNT],
  ])("a backfill that ends after the purge writes nothing: during %s", async (_name, request) => {
    await world.backfill({ gateway: world.interruptedAt(request, hideAndPurge) });
    await expectPurged();
  });

  test("a purge that waits for a page that is written takes it too", async () => {
    const [writing, purging] = await world.owner.transaction(async (barrier) => {
      await barrier.execute(sql`lock table ${starHistoryDays} in share mode`);
      const running = track(world.backfill());
      const writer = await waitBehind(
        world.owner,
        await backendOf(barrier),
        running,
        "write a page",
      );
      const hiding = track(hideAndPurge());
      await waitBehind(world.owner, writer, hiding, "wait for the page");
      return [running, hiding];
    });
    expect((await purging.settled).status).toBe("fulfilled");
    expect((await writing.settled).status).toBe("fulfilled");
    await expectPurged();
  });
});

describe("a deletion of all data", () => {
  /** Answers without the database, so that the write of the page is the first thing that waits. */
  const canned = {
    rest: ({ route, schema }: RestRequest) => {
      const week = Date.parse("2026-12-06") / 1_000;
      const body =
        route === COUNT ? { count: 1 } : [{ week, total: 1, days: [1, 0, 0, 0, 0, 0, 0] }];
      return Promise.resolve({ isChanged: true, data: schema.parse(body), nextPage: null });
    },
    graphql: () => Promise.resolve({ repository: { databaseId: world.repositoryOf() } }),
  } as unknown as GithubGateway;

  test("a page of stars that waits for a deletion is not stored", async () => {
    const { writer, tablesWithRows } = await deletionFirst(world, () =>
      world.backfill({ gateway: canned }),
    );
    expect(tablesWithRows).toEqual([]);
    expect(writer).toMatchObject({ status: "fulfilled" });
  });

  test("a deletion that waits for a page deletes it too", async () => {
    const { tablesWithRows } = await writerFirst(world, starHistoryDays, () =>
      world.backfill({ gateway: canned }),
    );
    expect(tablesWithRows).toEqual([]);
  });

  test("a turn that ends after a deletion queues no other job", async () => {
    const turn = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(turn.signal);
    const act = async () => {
      await deleteWithLock(world.app, deleteEverything);
      turn.abort(new Error("over"));
    };
    await world.backfill({ gateway: world.interruptedAt(HISTORY, act) });
    expect(await world.queuedBackfills()).toEqual([]);
  });
});
