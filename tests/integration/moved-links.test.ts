import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { releases, repoDocuments } from "@/platform/db/schema";
import { RENDERER_VERSION } from "@/platform/markdown";
import { readDocuments } from "@/features/repo-content/infrastructure/documents";
import { OWNER, SCHEDULED } from "./support/app-sync";
import { appIds, ids, names, reconcile, rename, setUp, world } from "./support/reconcile";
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
    expect((await names())[0]).toBe(name);
    expect(await texts(0)).toEqual([notMade, notMade]);
    expect(await texts(1)).toEqual(other);

    await sync(0);
    expect(await texts(0)).toEqual([madeFor(name), madeFor(name)]);
  },
);

test("a reconcile without another name writes no text", async () => {
  const versions = () =>
    world.owner.execute(
      "select xmin::text, path as id from repo_documents union all select xmin::text, tag from releases order by 2, 1",
    );
  const before = (await versions()).rows;
  await reconcile();
  expect((await versions()).rows).toEqual(before);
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

describe("a sync that read the old name, and stores after the reconcile", () => {
  test.each([
    ["the notes", () => world.content({ releases: [{ tag: "v1", body: `New ${LINK}` }] }, 0)],
    ["the files and the notes", () => content(0, `New ${LINK}`)],
    ["nothing", () => {}],
  ])("leaves no links to it when %s changed", async (_name, change) => {
    change();
    const during = world.interruptedAt("GET /repos/{owner}/{repo}", async () => {
      rename(present(ids[0]), "moved");
      await reconcile();
      expect((await names())[0]).toBe("moved");
    });
    const before = Number((await world.row()).lastSyncedAt);
    await sync(0, { gateway: during });
    expect(Number((await world.row()).lastSyncedAt)).toBeGreaterThan(before);
    expect(await texts(0)).toEqual([notMade, notMade]);

    await sync(0);
    expect((await names())[0]).toBe("moved");
    expect(await texts(0)).toEqual([madeFor("moved"), madeFor("moved")]);
  });
});
