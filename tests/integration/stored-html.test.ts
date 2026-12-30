import { beforeEach, describe, expect, test } from "vitest";
import { readDocuments, readReleaseNotes } from "@/features/repo-content/infrastructure/documents";
import { releases, repoDocuments } from "@/platform/db/schema";
import { RENDERER_VERSION, SAFE_SINCE_VERSION } from "@/platform/markdown";
import { startSyncWorld, type SyncWorld } from "./support/app-sync";
import { setupPostgres } from "./support/postgres";

/* What the pages get of the stored HTML: only what a pipeline without a known hole has made (ADR-0006). */

const postgres = setupPostgres();
let world: SyncWorld;
beforeEach(async () => {
  world = await startSyncWorld(postgres, 2);
});

interface Stored {
  readonly source: string | null;
  readonly html: string | null;
  readonly rendererVersion: number | null;
  readonly warningCode: string | null;
}
const HTML = "<p>stored</p>";
const PENDING = { html: null, warningCode: null, isPending: true };
const CASES: readonly (readonly [string, Stored, object])[] = [
  [
    "of this version",
    { source: "a", html: HTML, rendererVersion: RENDERER_VERSION, warningCode: null },
    { html: HTML, warningCode: null, isPending: false },
  ],
  [
    "of the oldest safe version",
    { source: "a", html: HTML, rendererVersion: SAFE_SINCE_VERSION, warningCode: null },
    { html: HTML, warningCode: null, isPending: false },
  ],
  [
    "of a version with a hole",
    { source: "a", html: HTML, rendererVersion: SAFE_SINCE_VERSION - 1, warningCode: null },
    PENDING,
  ],
  [
    "without a version",
    { source: "a", html: HTML, rendererVersion: null, warningCode: null },
    PENDING,
  ],
  [
    "that nobody has parsed yet",
    { source: "a", html: null, rendererVersion: null, warningCode: null },
    PENDING,
  ],
  [
    "with a warning of an old version",
    {
      ...{ source: "a", html: null },
      ...{ rendererVersion: SAFE_SINCE_VERSION - 1, warningCode: "too_slow" },
    },
    { html: null, warningCode: "too_slow", isPending: false },
  ],
  [
    "that is too large",
    { source: null, html: null, rendererVersion: null, warningCode: "too_large" },
    { html: null, warningCode: "too_large", isPending: false },
  ],
  [
    "that is blank",
    { source: " \n\t\u00a0", html: null, rendererVersion: null, warningCode: null },
    { html: null, warningCode: null, isPending: false },
  ],
];

describe.each(CASES)("a text %s", (_name, stored, expected) => {
  test("as a file", async () => {
    const row = { appId: world.appIdOf(), path: "ROADMAP.md", blobSha: "a", byteSize: 1 };
    await world.owner.insert(repoDocuments).values({ ...row, ...stored });
    expect(await readDocuments(world.app, world.appIdOf(), ["ROADMAP.md"])).toEqual([
      { path: "ROADMAP.md", ...expected },
    ]);
  });

  test("as the notes of a release", async () => {
    const { source, html, ...rest } = stored;
    await world.owner.insert(releases).values({
      ...{ appId: world.appIdOf(), githubReleaseId: 7, tag: "v1", isPrerelease: false },
      ...{ publishedAt: new Date(), url: "https://github.com/octo/app/releases/tag/v1" },
      ...{ notesSource: source, notesHtml: html, ...rest },
    });
    expect(await readReleaseNotes(world.app, world.appIdOf())).toEqual([
      { githubReleaseId: 7, ...expected },
    ]);
    expect(await readReleaseNotes(world.app, world.appIdOf(1))).toEqual([]);
  });
});

test("only the wanted files come, without their source, and a manifest is never pending", async () => {
  const row = { blobSha: "a", byteSize: 1, source: "{}" };
  const paths = ["ROADMAP.md", "docs/roadmap.md", "package.json"];
  await world.owner
    .insert(repoDocuments)
    .values(
      [0, 1].flatMap((app) => paths.map((path) => ({ ...row, path, appId: world.appIdOf(app) }))),
    );

  const read = await readDocuments(world.app, world.appIdOf(), ["ROADMAP.md", "package.json"]);

  expect(read.toSorted((one, other) => one.path.localeCompare(other.path))).toEqual([
    { path: "package.json", html: null, warningCode: null, isPending: false },
    { path: "ROADMAP.md", ...PENDING },
  ]);
  expect(await readDocuments(world.app, world.appIdOf(), [])).toEqual([]);
});
