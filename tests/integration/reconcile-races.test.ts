import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { OWNER, SCHEDULED } from "./support/app-sync";
import { deleteWithLock, writeWithLock, type LockedTransaction } from "@/platform/db/instance-lock";
import { apps, githubConnection, grantedRepositories } from "@/platform/db/schema";
import {
  backendOf,
  deleteEverything,
  deletionFirst,
  track,
  waitBehind,
  writerFirst,
} from "@/tests/support/deletion-race";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import { jobRows, LOCK, UNTIL } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { insertApp, present } from "./support/schema";

import {
  APP,
  INSTALLATION,
  LIST,
  RECONCILE,
  WRITE,
  altered,
  appIds,
  at,
  grant,
  grants,
  handlerWith,
  hide,
  ids,
  names,
  purge,
  reconcile,
  rename,
  rows,
  setUp,
  withListCount,
  stored,
  type Act,
  without,
  world,
} from "./support/reconcile";

const postgres = setupPostgres();
beforeEach(() => setUp(postgres));

describe("names", () => {
  test("a hidden app that was renamed gets its new name, and the app that has its old name now can store its sync", async () => {
    const [first = 0, second = 0] = ids;
    await hide(0);
    rename(first, "moved");
    rename(second, "first-app");
    await world.run(SCHEDULED, { index: 1 });
    expect(await names()).toEqual(["first-app", "second-app", "third-app"]);
    await reconcile();
    expect(await names()).toEqual(["moved", "first-app", "third-app"]);
    await world.makeDue({}, 1);
    await world.run(SCHEDULED, { index: 1 });
    expect((await world.row(1)).lastSyncedAt).not.toBeNull();
  });

  test.each([[false], [true]])(
    "two apps that swapped their names both get the right one, also if one of them is hidden: %s",
    async (isHidden) => {
      const [first = 0, second = 0] = ids;
      if (isHidden) await hide(0);
      rename(first, "between");
      rename(second, "first-app");
      rename(first, "second-app");
      await reconcile();
      expect(await names()).toEqual(["second-app", "first-app", "third-app"]);
    },
  );

  test("a name that an app outside the listing still holds stops no other update", async () => {
    const [first = 0, second = 0, third = 0] = ids;
    // The list lacks the second one, and is not complete. The first has its name now, the third that of the first.
    rename(second, "gone");
    rename(first, "second-app");
    rename(third, "FIRST-app");
    const { id } = world.control.putRepository({ name: "free" });
    await insertApp(world.database, { githubRepoId: id, name: "old", ownerLogin: OWNER.login });
    await reconcile(
      altered(LIST, (body: { repositories: { id: number }[] }) => ({
        ...body,
        repositories: body.repositories.filter((one) => one.id !== second),
      })),
    );
    expect(await names()).toEqual(["first-app", "second-app", "third-app", "free"]);
    await reconcile();
    expect(await names()).toEqual(["second-app", "gone", "FIRST-app", "free"]);
  });

  test("a name that a revoked app has is free at once", async () => {
    const [first = 0, second = 0] = ids;
    rename(first, "moved");
    rename(second, "first-app");
    grant(without(first));
    await reconcile();
    expect(await names()).toEqual(["first-app", "third-app"]);
  });

  test("a new owner login and another case are stored with a new generation, and nothing else of the app", async () => {
    await world.setApp({ ownerLogin: "old-login", name: "First-App", stars: 3 });
    const [before] = await rows();
    await reconcile();
    // The generation ends a sync that has read the old name.
    const syncGeneration = present(before).syncGeneration + 1;
    const named = { ownerLogin: OWNER.login, name: "first-app", syncGeneration };
    expect((await rows())[0]).toEqual({ ...before, ...named });
  });

  test("a list that changed while it was read can give one name twice: both apps keep theirs", async () => {
    await reconcile(
      altered(LIST, (body: { repositories: object[] }) => ({
        ...body,
        repositories: body.repositories.map((one, index) =>
          index < 2 ? { ...one, name: "same" } : one,
        ),
      })),
    );
    expect(await names()).toEqual(["first-app", "second-app", "third-app"]);
    expect(await grants()).toEqual(ids);
  });
});

describe("at the same time", () => {
  const waitsFor = async (tx: Pick<LockedTransaction, "execute">, goal: string) => {
    const running = track(reconcile());
    await waitBehind(world.owner, await backendOf(tx), running, goal);
    // In an object, because a transaction would wait for a promise.
    return running;
  };
  const expectDone = async (running: ReturnType<typeof track>) =>
    expect(await running.settled).toEqual({ status: "fulfilled", value: undefined });

  test("a reconcile that waits for a deletion writes nothing", async () => {
    const race = await deletionFirst(world.database, () => reconcile());
    expect(race.writer).toEqual({ status: "fulfilled", value: undefined });
    expect(race.tablesWithRows).toEqual([]);
  });

  test("a deletion that waits for a reconcile leaves nothing", async () => {
    const race = await writerFirst(world.database, githubConnection, () => reconcile());
    expect(race.writer.status).toBe("fulfilled");
    expect(race.tablesWithRows).not.toContain("github_connection");
    expect(await grants()).toEqual([]);
  });

  test.each([INSTALLATION, LIST, APP])(
    "a deletion after the answer to %s: nothing is written",
    async (route) => {
      if (route === APP) world.control.removeInstallation({ id: INSTALLATION_ID });
      else grant(without(present(ids[0])));
      const answered: Act = async (_request, count) => {
        if (count > 1) return;
        await deleteWithLock(world.app, async (tx) => {
          await deleteEverything(tx);
          // A new sign-in came at once, and there is an app again.
          await tx.execute(sql`update instance_state set status = 'active'`);
        });
        await insertApp(world.database, { githubRepoId: present(ids[0]) });
      };
      const { gateway, lists } = withListCount(at(route, { answered }));
      await reconcile(gateway);
      expect(lists.asked).toBe(route === LIST ? 2 : 0);
      expect(await stored()).toEqual([ids[0]]);
      expect(await world.owner.select().from(githubConnection)).toEqual([]);
      expect(await grants()).toEqual([]);
      expect(await world.events()).toEqual([]);
    },
  );

  test("a purge that the reconcile waits for", async () => {
    await hide(0);
    const waiting = await writeWithLock(world.app, WRITE, async (tx) => {
      const running = await waitsFor(tx, "wait for the purge");
      await purge(tx, 0);
      return running;
    });
    await expectDone(present(waiting.outcome === "written" ? waiting.value : null));
    expect(await stored()).toEqual(without(present(ids[0])));
    expect(await grants()).toEqual(without(present(ids[0])));
  });

  test("a purge after the list was read: the repository is not granted again", async () => {
    await reconcile();
    await hide(0);
    const answered = async () => {
      await writeWithLock(world.app, WRITE, (tx) => purge(tx, 0));
    };
    await reconcile(at(LIST, { answered }));
    expect(await grants()).toEqual(without(present(ids[0])));
  });

  test("a purge that waits for the reconcile deletes the grant that it stored", async () => {
    await hide(0);
    const [running, purging] = await world.owner.transaction(async (barrier) => {
      await barrier.execute(sql`lock table ${grantedRepositories} in share mode`);
      const started = track(reconcile());
      const pid = await waitBehind(world.owner, await backendOf(barrier), started, "store grants");
      const purged = track(writeWithLock(world.app, WRITE, (tx) => purge(tx, 0)));
      await waitBehind(world.owner, pid, purged, "wait for the reconcile");
      return [started, purged];
    });
    await expectDone(running);
    expect((await purging.settled).status).toBe("fulfilled");
    expect(await grants()).toEqual(without(present(ids[0])));
  });

  test("a sync that stores first is deleted, and one that ends later writes nothing", async () => {
    world.content({ items: [{ title: "Bug" }] }, 1);
    await reconcile();
    grant(without(present(ids[0])));
    // A sync has the row of the app.
    const running = await world.app.transaction(async (tx) => {
      const thisApp = eq(apps.id, present(appIds[0]));
      await tx.select().from(apps).where(thisApp).for("no key update");
      const waiting = await waitsFor(tx, "wait for the sync");
      await tx.update(apps).set({ lastSyncedAt: new Date() }).where(thisApp);
      return waiting;
    });
    await expectDone(running);
    expect(await stored()).toEqual(without(present(ids[0])));

    grant([present(ids[2])]);
    const during = world.interruptedAt("GET /repos/{owner}/{repo}", () => reconcile());
    await world.run(SCHEDULED, { index: 1, gateway: during });
    expect(await stored()).toEqual([ids[2]]);
    expect(await world.items()).toEqual([]);
  });

  test("a hide and a new name both stay", async () => {
    rename(present(ids[0]), "moved");
    const running = await world.app.transaction(async (tx) => {
      const hidden = { visibility: "hidden", hiddenAt: new Date() } as const;
      await tx
        .update(apps)
        .set(hidden)
        .where(eq(apps.id, present(appIds[0])));
      return waitsFor(tx, "wait for the hide");
    });
    await expectDone(running);
    expect(await world.row()).toMatchObject({ visibility: "hidden", name: "moved" });
  });

  test("a sync that takes a name meanwhile does not break the update of the others", async () => {
    rename(present(ids[0]), "wanted");
    rename(present(ids[2]), "third-new");
    const running = await world.app.transaction(async (tx) => {
      await tx
        .update(apps)
        .set({ name: "wanted" })
        .where(eq(apps.id, present(appIds[1])));
      return waitsFor(tx, "wait for the sync");
    });
    await expectDone(running);
    expect(await names()).toEqual(["wanted", "second-app", "third-new"]);
  });

  test("five requests give one more run", async () => {
    let runs = 0;
    let open = () => {};
    const closed = new Promise<void>((resolve) => (open = resolve));
    const gateway = at(INSTALLATION, {
      asked: async (_request, count) => {
        runs = count;
        if (count === 1) await closed;
      },
    });
    const request = () =>
      writeWithLock(world.app, LOCK, (tx) => world.jobs.send(tx, RECONCILE, null));
    await world.jobs.work(handlerWith(gateway));
    await request();
    await vi.waitFor(() => expect(runs).toBe(1), UNTIL);
    for (let left = 5; left > 0; left--) await request();
    open();
    await vi.waitFor(async () => {
      const states = (await jobRows(world.owner, RECONCILE.queue)).map(({ state }) => state);
      expect(states).toEqual(["completed", "completed"]);
    }, UNTIL);
    expect(runs).toBe(2);
  });
});
