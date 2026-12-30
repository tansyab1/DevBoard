import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { startSyncRun } from "@/features/sync/application";
import { writeWithLock } from "@/platform/db/instance-lock";
import { releases, repoDocuments } from "@/platform/db/schema";
import { JOBS } from "@/platform/jobs";
import { RENDERER_VERSION } from "@/platform/markdown";
import { readDocuments } from "@/features/repo-content/infrastructure/documents";
import { LOCK } from "./support/jobs";
import { OWNER, SCHEDULED, SHARED } from "./support/app-sync";
import { altered, LIST, appIds, ids, reconcile, rename, setUp, world } from "./support/reconcile";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";

/*
 * The reconcile can store a new name before the next sync of the app (R-003). The links in the stored HTML lead to
 * the old name then, which can belong to a stranger by now.
 */

const LINK = "[Guide](guide.md)";
const texts = async (index: number) => {
  const appId = present(appIds[index]);
  const files = await world.owner
    .select({
      html: repoDocuments.html,
      version: repoDocuments.rendererVersion,
      code: repoDocuments.warningCode,
    })
    .from(repoDocuments)
    .where(eq(repoDocuments.appId, appId))
    .orderBy(asc(repoDocuments.path));
  const notes = await world.owner
    .select({
      html: releases.notesHtml,
      version: releases.rendererVersion,
      code: releases.warningCode,
    })
    .from(releases)
    .where(eq(releases.appId, appId))
    .orderBy(asc(releases.tag));
  return [...files, ...notes];
};
const notMade = { html: null, version: null, code: null };
const madeFor = (name: string) => ({
  html: expect.stringContaining(`${OWNER.login}/${name}/`) as string,
  version: RENDERER_VERSION,
  code: null,
});
const content = (index: number, body = LINK) =>
  world.content(
    { files: { "ROADMAP.md": body }, commits: 1, releases: [{ tag: "v1", body }] },
    index,
  );
const sync = async (index: number, gateway?: Parameters<typeof world.run>[1]) => {
  await world.makeDue({}, index);
  await world.run(SCHEDULED, { index, ...gateway });
};

/** PostgreSQL gives a row another one with every write. */
const rowVersions = async () =>
  (
    await world.owner.execute(
      "select xmin::text, path as id from repo_documents union all select xmin::text, tag from releases order by 2, 1",
    )
  ).rows;

const postgres = setupPostgres();
beforeEach(async () => {
  await setUp(postgres);
  content(0);
  content(1);
  await sync(0);
  await sync(1);
  expect(await texts(0)).toEqual([madeFor("first-app"), madeFor("first-app")]);
});

test.each([
  ["another name", "moved"],
  // GitHub finds both, but only one rule for all is simpler to trust.
  ["another case", "First-App"],
])(
  "a rename to %s takes the HTML of this app, and its next sync makes it anew",
  async (_n, name) => {
    const other = await texts(1);
    rename(present(ids[0]), name);
    await reconcile();
    expect((await world.row()).name).toBe(name);
    expect(await texts(0)).toEqual([notMade, notMade]);
    expect(await texts(1)).toEqual(other);

    await sync(0);
    expect(await texts(0)).toEqual([madeFor(name), madeFor(name)]);
  },
);

test("a reconcile without another name writes no text", async () => {
  const before = await rowVersions();
  await reconcile();
  expect(await rowVersions()).toEqual(before);
});

test("a warning stays a warning", async () => {
  const old = { rendererVersion: RENDERER_VERSION, warningCode: "too_slow" };
  await world.owner.update(repoDocuments).set({ ...old, html: null });
  await world.owner.update(releases).set({ ...old, notesHtml: null });
  const before = await texts(0);

  rename(present(ids[0]), "moved");
  await reconcile();

  expect(await texts(0)).toEqual(before);
  expect(await readDocuments(world.app, present(appIds[0]), ["ROADMAP.md"])).toEqual([
    { path: "ROADMAP.md", html: null, warningCode: "too_slow", isPending: false },
  ]);
});

describe("a sync that runs while the reconcile stores another name", () => {
  const nameNow = async () => (await world.row()).name;
  const moveTo = async (name: string) => {
    rename(present(ids[0]), name);
    await reconcile();
    expect(await nameNow()).toBe(name);
  };
  const during = (act: () => Promise<void>) => ({
    gateway: world.interruptedAt("GET /repos/{owner}/{repo}", act),
  });

  test.each([
    ["the notes", () => world.content({ releases: [{ tag: "v1", body: `New ${LINK}` }] }, 0)],
    ["the files and the notes", () => content(0, `New ${LINK}`)],
    ["nothing", () => {}],
  ])("stores nothing when %s changed, and the next one stores all of it", async (_name, change) => {
    change();
    const before = await world.row();
    await sync(
      0,
      during(() => moveTo("moved")),
    );
    expect(await nameNow()).toBe("moved");
    expect(await texts(0)).toEqual([notMade, notMade]);
    const after = await world.row();
    expect(after.lastSyncedAt).toEqual(before.lastSyncedAt);
    expect(after).toMatchObject({ lastErrorCode: null, consecutiveFailures: 0 });
    // It is still due, so the next tick starts it again.
    expect(Number(after.nextSyncAt)).toBeLessThan(Date.now());

    await world.run(SCHEDULED, { index: 0 });
    expect(Number((await world.row()).lastSyncedAt)).toBeGreaterThan(Number(before.lastSyncedAt));
    expect(await nameNow()).toBe("moved");
    expect(await texts(0)).toEqual([madeFor("moved"), madeFor("moved")]);
  });

  test("leaves no links to a name that was there only for a moment", async () => {
    rename(present(ids[0]), "middle");
    await sync(
      0,
      during(async () => {
        await reconcile();
        await moveTo("first-app");
      }),
    );
    expect(await nameNow()).toBe("first-app");
    expect(await texts(0)).toEqual([notMade, notMade]);
    await world.run(SCHEDULED, { index: 0 });
    expect(await texts(0)).toEqual([madeFor("first-app"), madeFor("first-app")]);
  });

  test("does not end the run of the owner, and the next one does", async () => {
    await writeWithLock(world.app, LOCK, (transaction) =>
      startSyncRun(transaction, { kind: "refresh_app", appIds: [present(appIds[0])] }),
    );
    const manual = async () =>
      (await world.runItems()).find(({ trigger }) => trigger === "manual")?.status;
    await world.run(SHARED, { index: 0, ...during(() => moveTo("moved")) });
    expect(await manual()).not.toBe("succeeded");
    expect(await manual()).not.toBe("failed");
    await world.run(SHARED, { index: 0 });
    expect(await manual()).toBe("succeeded");
  });
});

test("the sync after a new name reads the people of the app again, whose job could be running", async () => {
  await world.owner.execute("delete from pgboss.job where name = 'app-enrich'");
  rename(present(ids[0]), "moved");
  await reconcile();
  await sync(0);
  expect((await world.queued(JOBS.appEnrich.queue)).map(({ data }) => data)).toEqual([
    { appId: present(appIds[0]) },
  ]);
});

test("an app whose new name another one still holds loses its HTML too, once", async () => {
  const [first = 0, second = 0] = ids;
  rename(second, "gone");
  rename(first, "second-app");
  const other = await texts(1);
  // The list lacks the second app and is not complete, so that one keeps the name.
  const withoutSecond = () =>
    altered(LIST, (body: { repositories: { id: number }[] }) => ({
      ...body,
      repositories: body.repositories.filter(({ id }) => id !== second),
    }));
  await reconcile(withoutSecond());
  expect((await world.row()).name).toBe("first-app");
  expect(await texts(0)).toEqual([notMade, notMade]);
  expect(await texts(1)).toEqual(other);

  const before = await rowVersions();
  const { syncGeneration } = await world.row();
  await reconcile(withoutSecond());
  expect((await world.row()).name).toBe("first-app");
  expect(await rowVersions()).toEqual(before);
  expect((await world.row()).syncGeneration).toBe(syncGeneration);
});
