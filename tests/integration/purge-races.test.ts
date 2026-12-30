import { asc, eq, sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { deleteUnusedPeople } from "@/features/portfolio/application";
import { cleanUpPeople, purgeApp } from "@/features/portfolio/application/purge";
import {
  activityItems,
  appContributors,
  apps,
  excludedRepositories,
  githubUsers,
  grantedRepositories,
} from "@/platform/db/schema";
import { GatewayError, type GithubGateway } from "@/platform/github/gateway";
import { logger } from "@/platform/logging";
import { backendOf, track, type Tracked, waitBehind } from "@/tests/support/deletion-race";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import { SCHEDULED } from "./support/app-sync";
import { setupPostgres } from "./support/postgres";
import {
  APP,
  INSTALLATION,
  LIST,
  appIds,
  at,
  grant,
  grants,
  hide,
  ids,
  names,
  reconcile,
  rename,
  setUp,
  stored,
  without,
  world,
} from "./support/reconcile";
import { insertApp, present } from "./support/schema";

/*
 * The real purge against the real `app-sync` and `installation-reconcile`. `purge.test.ts` has the purge with
 * one sync, and `reconcile-races.test.ts` the reconcile with one deletion. Here are the orders that need more.
 */

const RELEASES = "GET /repos/{owner}/{repo}/releases";
const NAME = "first-app";
const [OWN, BOTH, OTHER, HELPER] = ["own-author", "both-author", "other-author", "both-helper"];

const postgres = setupPostgres();
beforeEach(async () => {
  vi.spyOn(logger, "audit").mockImplementation(() => {});
  await setUp(postgres);
});

const purge = (index = 0) =>
  purgeApp(
    { appId: present(appIds[index]), requestId: "" },
    { db: world.app, checkOwner: () => Promise.resolve() },
  );
const hideAndPurge = async (index = 0) => {
  await hide(index);
  await purge(index);
};
const cleanUp = () => cleanUpPeople(world.app, world.context.log);
const id = (index: number) => present(ids[index]);
const excluded = async () =>
  (await world.owner.select().from(excludedRepositories)).map((row) => row.githubRepoId);

/** Every table with a row that has the ID or a name of the purged app, or the ID of its repository. */
async function traces(...purgedNames: readonly string[]): Promise<string[]> {
  const { rows: tables } = await world.owner.execute<{ name: string }>(
    sql`select tablename as name from pg_tables where schemaname = 'public' order by 1`,
  );
  const words = [present(appIds[0]), NAME, ...purgedNames];
  const found: string[] = [];
  for (const { name } of tables) {
    const { rows } = await world.owner.execute<{ row: Record<string, unknown> }>(
      sql`select to_jsonb(t) as row from ${sql.identifier(name)} t`,
    );
    const isOfPurged = ({ row }: (typeof rows)[number]) =>
      row.github_repo_id === id(0) || words.some((word) => JSON.stringify(row).includes(word));
    if (rows.some(isOfPurged)) found.push(name);
  }
  return found;
}
/** Only the exclusion is left, and these other apps are still there. */
async function expectPurged(left: readonly number[] = without(id(0)), ...newNames: string[]) {
  expect(await traces(...newNames)).toEqual(["excluded_repositories"]);
  expect(await excluded()).toEqual([id(0)]);
  expect(await stored()).toEqual(left);
}

/** Holds `first` at its write to `table` while `act` runs, which gets the ID of its connection. */
function whileHeld<A, B>(
  table: PgTable,
  first: () => Promise<A>,
  act: (holder: number) => Promise<B>,
): Promise<[Tracked<A>, B]> {
  return world.owner.transaction(async (barrier) => {
    await barrier.execute(sql`lock table ${table} in share mode`);
    const one = track(first());
    const goal = `write to ${getTableConfig(table).name}`;
    const holder = await waitBehind(world.owner, await backendOf(barrier), one, goal);
    return [one, await act(holder)];
  });
}
/** Holds `first` at its write to `table`, and starts `second`, which has to wait for it. */
async function inOrder(
  table: PgTable,
  first: () => Promise<unknown>,
  second: () => Promise<unknown>,
) {
  const [one, two] = await whileHeld(table, first, async (holder) => {
    const waiting = track(second());
    await waitBehind(world.owner, holder, waiting, "wait for the first");
    return waiting;
  });
  return Promise.all([one.settled, two.settled]);
}
const DONE = { status: "fulfilled", value: undefined };

/** Fails if `work` waits for this connection, which goes on only later. */
async function expectNoWait(holder: number, work: Promise<unknown>): Promise<void> {
  const running = track(work);
  await expect(waitBehind(world.owner, holder, running, "wait")).rejects.toThrow("It ended");
  expect(await running.settled).toEqual(DONE);
}

/** Runs `work` up to the answer to this request, and gives what lets it go on and end. */
async function stopped(
  work: (gateway: GithubGateway) => Promise<void>,
  route: string,
  number = 1,
): Promise<() => Promise<void>> {
  const [reached, open] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const answered = async (_request: unknown, count: number) => {
    if (count !== number) return;
    reached.resolve();
    await open.promise;
  };
  const running = work(at(route, { answered }));
  await Promise.race([
    reached.promise,
    running.then(() => Promise.reject(new Error(`It ended before ${route}.`))),
  ]);
  return () => {
    open.resolve();
    return running;
  };
}
const syncOf = (index: number) => (gateway?: GithubGateway) =>
  world.run(SCHEDULED, { index, ...(gateway && { gateway }) });

describe("a reconcile that listed before the purge", () => {
  test.each([
    ["the installation was read", INSTALLATION, 1],
    ["the list was read", LIST, 1],
    ["the second list was read", LIST, 2],
  ])("does not import: %s", async (_name, route, number) => {
    await reconcile();
    // The second list is read because of an app whose access is gone. A new repository is granted too.
    grant(without(id(1)));
    const goOn = await stopped(reconcile, route, number);
    await hideAndPurge();
    await goOn();
    await expectPurged([id(2)]);
    expect(await grants()).toEqual([id(2)]);
  });

  test("does not import when it waits for the purge with its list", async () => {
    rename(id(2), "third-new");
    const goOn = await stopped(reconcile, LIST);
    await hide(0);
    expect(await inOrder(excludedRepositories, purge, goOn)).toEqual([DONE, DONE]);
    await expectPurged();
    expect(await grants()).toEqual(without(id(0)));
    expect(await names()).toEqual(["second-app", "third-new"]);
  });

  test("has the lock first: the grant and the new name that it stored are purged", async () => {
    await hide(0);
    rename(id(0), "marker-new");
    expect(await inOrder(apps, reconcile, purge)).toEqual([DONE, DONE]);
    await expectPurged(undefined, "marker-new");
    // Neither does the next one, for which it is still granted.
    await reconcile();
    await expectPurged(undefined, "marker-new");
    expect(await grants()).toEqual(without(id(0)));
  });

  test("fails with its second list: nothing is deleted, and nothing comes back", async () => {
    await reconcile();
    grant(without(id(1)));
    const asked = async (_request: unknown, count: number) => {
      if (count === 1) return;
      await hideAndPurge();
      throw new GatewayError("server_error");
    };
    await reconcile(at(LIST, { asked }));
    await expectPurged();
    expect(await grants()).toEqual(without(id(0)));
  });

  test("does not import, although a sync of the app and one of another app end with it", async () => {
    for (const index of [0, 1]) world.content({ items: [{ title: "Bug", author: BOTH }] }, index);
    const work = [
      await stopped(reconcile, LIST),
      await stopped(syncOf(0), RELEASES),
      await stopped(syncOf(1), RELEASES),
    ];
    await hideAndPurge();
    await cleanUp();
    await Promise.all(work.map((goOn) => goOn()));
    await expectPurged();
    expect(await grants()).toEqual(without(id(0)));
    expect(await world.items()).toMatchObject([{ appId: appIds[1] }]);
    expect((await world.row(1)).lastSyncedAt).not.toBeNull();
  });
});

describe("a repository that is purged while its access is gone", () => {
  test("the purge comes first: the reconcile finds no app, and the exclusion stays", async () => {
    await reconcile();
    await hide(0);
    grant(without(id(0)));
    const goOn = await stopped(reconcile, LIST, 2);
    expect(await inOrder(excludedRepositories, purge, goOn)).toEqual([DONE, DONE]);
    await expectPurged();
    grant(null);
    await reconcile();
    await expectPurged();
    expect(await grants()).toEqual(without(id(0)));
  });

  test("the reconcile comes first: the purge finds no app and excludes nothing", async () => {
    await reconcile();
    await hide(0);
    grant(without(id(0)));
    const [reconciled, purged] = await inOrder(grantedRepositories, reconcile, purge);
    expect(reconciled).toEqual(DONE);
    expect(purged).toMatchObject({ status: "rejected", reason: { code: "not_found" } });
    expect(await traces()).toEqual([]);
    // So a new grant brings it back (R-006).
    grant(null);
    await reconcile();
    expect(await grants()).toEqual(ids);
  });

  test("the App is uninstalled: every app goes, and the exclusion stays for the next installation", async () => {
    await reconcile();
    world.control.removeInstallation({ id: INSTALLATION_ID });
    const goOn = await stopped(reconcile, APP);
    await hide(0);
    expect(await inOrder(excludedRepositories, purge, goOn)).toEqual([DONE, DONE]);
    await expectPurged([]);
    expect(await grants()).toEqual([]);
  });

  test("the App is uninstalled and the reconcile comes first: the purge finds no app and excludes nothing", async () => {
    await reconcile();
    // The reconcile deletes in the order of the IDs, so its first write has the app with the lowest one.
    const lowest = appIds.indexOf(present(appIds.toSorted()[0]));
    await hide(lowest);
    world.control.removeInstallation({ id: INSTALLATION_ID });
    const [reconciled, purged] = await inOrder(grantedRepositories, reconcile, () => purge(lowest));
    expect(reconciled).toEqual(DONE);
    expect(purged).toMatchObject({ status: "rejected", reason: { code: "not_found" } });
    expect([await stored(), await grants(), await excluded()]).toEqual([[], [], []]);
  });
});

test("a sync of the purged app writes nothing into the app that was imported again", async () => {
  world.content({ items: [{ title: "Bug", author: OWN }], commits: 3 });
  const goOn = await stopped(syncOf(0), RELEASES);
  await hideAndPurge();
  // What "Unhide and re-import" does (T-061).
  await world.owner.delete(excludedRepositories);
  await insertApp(world.database, { githubRepoId: id(0), name: NAME });
  const again = () =>
    world.owner
      .select()
      .from(apps)
      .where(eq(apps.githubRepoId, id(0)));
  const before = await again();
  await goOn();
  expect(await again()).toEqual(before);
  expect(await world.items()).toEqual([]);
  expect(await world.owner.select().from(githubUsers)).toEqual([]);
});

describe("shared contributors of another app stay", () => {
  const logins = async () =>
    (await world.owner.select().from(githubUsers)).map(({ login }) => login).toSorted();
  /** Of the second app. */
  const authors = async () =>
    (
      await world.owner
        .select({ login: githubUsers.login })
        .from(activityItems)
        .innerJoin(githubUsers, eq(githubUsers.githubUserId, activityItems.authorId))
        .where(eq(activityItems.appId, present(appIds[1])))
        .orderBy(asc(githubUsers.login))
    ).map(({ login }) => login);
  const contributors = () =>
    world.owner
      .select({ appId: appContributors.appId, login: githubUsers.login })
      .from(appContributors)
      .innerJoin(githubUsers, eq(githubUsers.githubUserId, appContributors.githubUserId));

  /** Both apps have an author and a contributor in common, and each has an author of its own. */
  beforeEach(async () => {
    world.content({ items: [BOTH, OWN].map((author) => ({ title: "Bug", author })) });
    world.content({ items: [BOTH, OTHER].map((author) => ({ title: "Bug", author })) }, 1);
    for (const index of [0, 1]) await syncOf(index)();
    // Until T-088, no sync writes these.
    const helper = { githubUserId: 5, login: HELPER, isBot: false };
    await world.owner.insert(githubUsers).values(helper);
    await world.owner.insert(appContributors).values(
      [0, 1].map((index) => ({
        ...{ appId: present(appIds[index]), githubUserId: 5 },
        ...{ commits: 4, rank: 1 },
      })),
    );
    for (const index of [0, 1]) await world.makeDue({ lastFullSyncAt: null }, index);
  });
  const expectShared = async () => {
    await expectPurged();
    expect(await authors()).toEqual([BOTH, OTHER].toSorted());
    expect(await contributors()).toEqual([{ appId: appIds[1], login: HELPER }]);
    expect(await logins()).toEqual([BOTH, HELPER, OTHER].toSorted());
  };

  test("both apps sync during the purge of one", async () => {
    const work = [await stopped(syncOf(0), RELEASES), await stopped(syncOf(1), RELEASES)];
    await hideAndPurge();
    await cleanUp();
    await expectShared();
    const { lastSyncedAt } = await world.row(1);
    await Promise.all(work.map((goOn) => goOn()));
    await expectShared();
    expect((await world.row(1)).lastSyncedAt).not.toEqual(lastSyncedAt);
  });

  test("the sync of the other app stores its people while the purge is held, and does not wait", async () => {
    await hide(0);
    const [purging] = await whileHeld(excludedRepositories, purge, (purger) =>
      expectNoWait(purger, syncOf(1)()),
    );
    expect(await purging.settled).toEqual(DONE);
    await cleanUp();
    await expectShared();
  });

  test("the sync of the other app holds its people, and the purge does not wait", async () => {
    await hide(0);
    const [syncing] = await whileHeld(githubUsers, syncOf(1), (syncer) =>
      expectNoWait(syncer, purge()),
    );
    expect(await syncing.settled).toEqual(DONE);
    await cleanUp();
    await expectShared();
  });

  test("the clean-up deletes a person first: the sync that needs it waits, and stores it again", async () => {
    await hideAndPurge();
    expect(await logins()).toContain(OWN);
    world.content({ items: [{ title: "Third", author: OWN }] }, 2);
    const syncing = await world.app.transaction(async (tx) => {
      await deleteUnusedPeople(tx);
      const running = track(syncOf(2)());
      await waitBehind(world.owner, await backendOf(tx), running, "wait for the clean-up");
      return running;
    });
    expect(await syncing.settled).toEqual(DONE);
    expect(await logins()).toEqual([BOTH, HELPER, OTHER, OWN].toSorted());
    expect((await world.row(2)).lastSyncedAt).not.toBeNull();
    await expectPurged();
  });

  test("the clean-ups of a purge and of a reconcile run at once, and neither waits", async () => {
    await hideAndPurge();
    await world.app.transaction(async (tx) => {
      await deleteUnusedPeople(tx);
      await expectNoWait(await backendOf(tx), reconcile());
    });
    await expectShared();
    expect(await names()).toEqual(["second-app", "third-app"]);
  });
});
