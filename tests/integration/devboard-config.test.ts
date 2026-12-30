import { eq } from "drizzle-orm";
import { Client } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listParts } from "@/app/api/v1/apps/parts";
import { listApps } from "@/features/portfolio/application/list";
import {
  applyAppSettings,
  readAppSettings,
  readConfigWarning,
} from "@/features/repo-content/application";
import type { Database } from "@/platform/db";
import type * as DatabaseModule from "@/platform/db";
import { writeWithLock } from "@/platform/db/instance-lock";
import { apps, repoDocuments } from "@/platform/db/schema";
import { SCHEDULED, SHARED, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { LOCK } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { insertApp, present } from "./support/schema";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));

const postgres = setupPostgres();
let world: SyncWorld;
beforeEach(async () => {
  world = await startSyncWorld(postgres);
  getWebDatabase.mockReturnValue(world.app);
});

const FILE = ".devboard.yml";
const VALID = `status: maintained
links:
  docs: https://docs.example.com
  demo: https://demo.example.com
  site: https://site.example.com
  package: https://pypi.org/project/demo/
  custom:
    - label: Blog
      url: https://blog.example.com
`;

/** One sync after a push that leaves the repository with these files. */
async function syncWith(files: Record<string, string>, commits = 1) {
  world.content({ files, commits });
  // GitHub's times have no parts of a second, so a push needs a later one to be seen.
  const time = new Date(Date.now() + commits * 1_000).toISOString().replace(/\.\d+/, "");
  const id = world.repositoryOf();
  const change = { homepage: "https://old.example", pushedAt: time, updatedAt: time };
  world.control.updateRepository({ id, ...change });
  await world.makeDue();
  world.requests();
  await world.run(SCHEDULED);
  expect((await world.row()).lastErrorCode).toBeNull();
}
const shown = async () => {
  const { apps: found } = await listApps({ visibility: "visible", limit: 10 }, listParts);
  const { status, statusSource, links } = present(found[0]);
  return { status, statusSource, links: links.map(({ type, url }) => `${type} ${url}`) };
};
const warning = () => readConfigWarning(world.appIdOf());
const document = async () =>
  (await world.owner.select().from(repoDocuments)).find(({ path }) => path === FILE);

describe("the file reaches the overview", () => {
  test("a status in the file changes the overview after a sync, and the derived one comes back without it", async () => {
    await syncWith({});
    const before = await shown();
    expect(before).toMatchObject({ statusSource: "derived" });
    expect(before.links).toContain("homepage https://old.example/");

    await syncWith({ [FILE]: VALID }, 2);
    const { links, ...status } = await shown();
    expect(status).toEqual({ status: "maintained", statusSource: "config" });
    expect(links).toEqual([
      expect.stringMatching(/^github /),
      "docs https://docs.example.com",
      "demo https://demo.example.com",
      "site https://site.example.com",
      "package https://pypi.org/project/demo/",
      "custom https://blog.example.com",
    ]);
    expect(await warning()).toBeNull();

    await syncWith({}, 3);
    expect(await shown()).toEqual(before);
  });

  test("the first sync of an app takes the settings over too", async () => {
    world.content({ files: { [FILE]: "status: archived" }, commits: 1 });
    await world.run(SHARED);
    expect(await shown()).toMatchObject({ status: "archived", statusSource: "config" });
  });

  test("another link alone is taken over too", async () => {
    const withDocs = (url: string) => ({ [FILE]: `status: idea\nlinks: { docs: "${url}" }` });
    await syncWith(withDocs("https://a.example"));
    await syncWith(withDocs("https://b.example"), 2);
    expect(await world.row()).toMatchObject({
      configStatus: "idea",
      configLinks: [{ url: "https://b.example" }],
    });
  });

  test("a file that sets less than before takes the rest away", async () => {
    await syncWith({ [FILE]: VALID });
    await syncWith({ [FILE]: "links: { docs: https://docs.example.com }" }, 2);
    expect(await world.row()).toMatchObject({
      configStatus: null,
      configLinks: [{ type: "docs", label: "Docs", url: "https://docs.example.com" }],
    });
  });
});

describe("a file with a mistake", () => {
  test("is ignored as a whole with a warning, until it is right again", async () => {
    await syncWith({ [FILE]: VALID });
    await syncWith({ [FILE]: `${VALID}\nstauts: idea` }, 2);
    expect(await warning()).toEqual({ code: "unknown_key", line: 11, key: "stauts" });
    expect(await world.row()).toMatchObject({ configStatus: null, configLinks: [] });
    expect(await shown()).toMatchObject({ statusSource: "derived" });

    await syncWith({ [FILE]: VALID }, 3);
    expect(await warning()).toBeNull();
    expect(await shown()).toMatchObject({ status: "maintained", statusSource: "config" });
  });

  test("a link with another scheme than http or https is refused", async () => {
    await syncWith({ [FILE]: "status: idea\nlinks:\n  docs: javascript:alert(1)" });
    expect(await warning()).toEqual({ code: "invalid_link", line: 3 });
    expect(JSON.stringify([await document(), await world.row()])).not.toContain("javascript");
    expect(world.logged.join()).not.toContain("javascript");
  });

  test.each<[string, string, object]>([
    ["more than 1 MB", "#".repeat(1_048_577), { code: "too_large" }],
    ["a binary file", "status\0: idea", { code: "failed" }],
    [
      "characters that PostgreSQL cannot hold",
      '"\\0\\uD800": 1',
      { code: "unknown_key", line: 1, key: "\uFFFD\uFFFD" },
    ],
  ])("%s", async (_, text, expected) => {
    await syncWith({ [FILE]: VALID });
    await syncWith({ [FILE]: text, "ROADMAP.md": "# Next" }, 2);
    expect(await warning()).toEqual(expected);
    expect(await world.row()).toMatchObject({ configStatus: null, configLinks: [] });
    expect(await world.owner.select().from(repoDocuments)).toHaveLength(2);
  });

  test("the warning goes with the file, also if it has only another name", async () => {
    await syncWith({ [FILE]: "status: no" });
    expect(await warning()).toEqual({ code: "invalid_status", line: 1 });
    await syncWith({ ".devboard.yaml": "status: idea" }, 2);
    expect(await warning()).toBeNull();
    expect(await world.row()).toMatchObject({ configStatus: null });
  });
});

test("a mistake in another file is none of this one", async () => {
  await syncWith({ "package.json": "{", [FILE]: "status: idea" });
  expect(await warning()).toBeNull();
  await syncWith({ "package.json": "{" }, 2);
  expect(await warning()).toBeNull();
});

describe("what a sync costs", () => {
  test("the file is read once, and not again until it changes", async () => {
    const blobs = () => world.requests().filter((kind) => kind === "blob").length;
    await syncWith({ [FILE]: VALID });
    expect(blobs()).toBe(1);
    await syncWith({ [FILE]: VALID, "docs/other.md": "x" }, 2);
    expect(blobs()).toBe(0);
    expect(await shown()).toMatchObject({ status: "maintained" });
    await syncWith({ [FILE]: "status: no" }, 3);
    expect(blobs()).toBe(1);
    await syncWith({ [FILE]: "status: no", "docs/other.md": "x" }, 4);
    expect(blobs()).toBe(0);
    expect(await warning()).not.toBeNull();
  });

  test("a whole text of an older version is taken over without a push and without a request", async () => {
    await syncWith({ [FILE]: VALID });
    await world.owner.update(repoDocuments).set({ source: VALID, rendererVersion: null });
    await world.setApp({ configStatus: null, configLinks: [] });
    await world.makeDue();
    world.requests();
    await world.run(SCHEDULED);
    expect(world.requests()).not.toContain("blob");
    expect(await shown()).toMatchObject({ status: "maintained", statusSource: "config" });
    expect((await document())?.source).not.toContain("custom:");
  });

  test("a download that fails leaves the settings as they were", async () => {
    await syncWith({ [FILE]: VALID });
    const before = await shown();
    world.control.addFault({
      match: { kind: "blob" },
      effect: { type: "answer", status: 500 },
    });
    world.content({ files: { [FILE]: "status: idea" }, commits: 2 });
    await world.makeDue();
    await world.run(SCHEDULED);
    expect((await world.row()).lastErrorCode).not.toBeNull();
    expect(await shown()).toEqual(before);
    expect(await warning()).toBeNull();
  });
});

describe("the port", () => {
  const apply = async (appId: string) => {
    const written = await writeWithLock(world.app, LOCK, (tx) => applyAppSettings(tx, { appId }));
    if (written.outcome !== "written") throw new Error("Nothing was stored");
    return written.value;
  };
  const store = (appId: string, status: string) =>
    world.owner.insert(repoDocuments).values({
      ...{ appId, path: FILE, blobSha: "a", byteSize: 1, rendererVersion: 1 },
      source: JSON.stringify({ status, links: [] }),
    });

  test("says whether settings were written or removed, and changes no other app", async () => {
    const other = await insertApp(world.database, { name: "other", configStatus: "archived" });
    const appId = world.appIdOf();
    expect(await apply(appId)).toBe(false);
    await store(appId, "idea");
    expect(await apply(appId)).toBe(true);
    expect(await apply(appId)).toBe(false);
    await world.owner.delete(repoDocuments);
    expect(await apply(appId)).toBe(true);
    expect(await apply(appId)).toBe(false);
    const [kept] = await world.owner.select().from(apps).where(eq(apps.id, other));
    expect(kept?.configStatus).toBe("archived");
  });

  test("the settings of 10 and of 200 apps are read with one query", async () => {
    const ids: string[] = [];
    for (let index = 0; index < 200; index++) {
      const values = index % 2 === 0 ? { configStatus: "idea" as const } : {};
      ids.push(await insertApp(world.database, { name: `app-${index}`, ...values }));
    }
    const query = vi.spyOn(Client.prototype, "query");
    for (const count of [10, 200]) {
      query.mockClear();
      const settings = await readAppSettings(ids.slice(0, count));
      expect(query).toHaveBeenCalledTimes(1);
      expect([...settings.keys()].toSorted()).toEqual(
        ids
          .slice(0, count)
          .filter((_, index) => index % 2 === 0)
          .toSorted(),
      );
      expect(settings.get(present(ids[0]))).toEqual({ status: "idea", links: [] });
    }
    query.mockClear();
    expect((await readAppSettings([])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});
