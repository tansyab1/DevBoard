import { eq, ne } from "drizzle-orm";
import { inspect } from "node:util";
import * as toml from "smol-toml";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import {
  prepareDocuments,
  storeDocuments,
} from "@/features/repo-content/application/ports/store-documents";
import { readDocuments } from "@/features/repo-content/infrastructure/documents";
import { readSyncStart, storeSync, type SyncResult } from "@/features/sync/infrastructure/store";
import type { Database } from "@/platform/db";
import { writeWithLock } from "@/platform/db/instance-lock";
import { apps, instanceState, releases, repoDocuments } from "@/platform/db/schema";
import { createGateway } from "@/platform/github/gateway";
import { readDefaultBranch } from "@/platform/github/graphql/repository";
import { createPauseRecorder, createProbe } from "@/platform/github/probe";
import { createOutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import * as markdown from "@/platform/markdown";
import * as race from "@/tests/support/deletion-race";
import { startFakeGithub } from "@/tools/fake-github/server";
import { setupPostgres } from "./support/postgres";
import { insertApp, present } from "./support/schema";

// The real pipeline, whose calls are counted. A test can give another answer for one of them.
vi.mock("@/platform/markdown", async (importOriginal) => {
  const original = await importOriginal<typeof markdown>();
  return { ...original, renderMarkdown: vi.fn(original.renderMarkdown) };
});
vi.mock("smol-toml", { spy: true });
const { MAX_SOURCE_BYTES, RENDERER_VERSION } = markdown;
const render = vi.mocked(markdown.renderMarkdown);
beforeEach(() => void render.mockClear());

const GENERATION = 3;
const LOCK = { lock: "key share", generation: GENERATION } as const;
const LOGIN = "demo-owner";
const ROADMAP = "ROADMAP.md";
const OLD_VERSION = RENDERER_VERSION - 1;
const postgres = setupPostgres();

async function connect() {
  const fake = await startFakeGithub({ webUrl: "https://github.com" });
  onTestFinished(() => fake.close());
  const { api, web } = fake.urls;
  const token = fake.installationToken();
  const lines: string[] = [];
  const settle = () => Promise.resolve();
  const gateway = createGateway(
    {
      config: { githubApiUrl: api },
      fetch: createOutboundFetch({ environment: "test", githubApiUrl: api, githubWebUrl: web }),
      tokens: { get: () => Promise.resolve(token), drop: () => Promise.resolve([]) },
      database: {} as Database,
      clock: { now: () => Date.now(), wait: settle },
      random: () => 0.5,
      log: createLogger((line) => lines.push(line)),
      onResume: () => {},
    },
    {
      createPauseRecorder,
      createProbe,
      createBudget: () => ({ reserve: () => Promise.resolve({ isGranted: true, settle }) }),
      createBreaker: () => ({ admit: () => true, test: () => Promise.resolve("closed") }),
    },
  );
  return { fake, gateway, lines };
}

/** An app with its repository at the fake GitHub, and the two steps of a sync that concern its files. */
type Files = Record<string, string>;
async function setUp(files: Files = {}, links: Files = {}) {
  const [{ fake, gateway, lines }, database] = await Promise.all([
    connect(),
    postgres.createDatabase(),
  ]);
  const { app, owner } = database;
  await owner.update(instanceState).set({ status: "active", dataGeneration: GENERATION });
  const { id: repositoryId, name } = present(fake.control.state().repositories[0]);
  const appId = await insertApp(database, { githubRepoId: repositoryId, ownerLogin: LOGIN, name });
  const repository = { owner: LOGIN, name };
  const target = { repository, repositoryId, purpose: "scheduled" } as const;

  const push = (now: Files, linked: Files = {}) =>
    fake.control.putContent({
      repository: repositoryId,
      commits: 1,
      files: now,
      links: linked,
    });
  const readBranch = () => readDefaultBranch(gateway, target);
  type Branch = Awaited<ReturnType<typeof readBranch>> | null;
  const prepare = (branch: Branch) => prepareDocuments(app, gateway, { ...target, appId, branch });
  const store = (prepared: Awaited<ReturnType<typeof prepare>>) =>
    writeWithLock(app, LOCK, (transaction) => storeDocuments(transaction, prepared));
  /** Gives the number of files that changed. `null` stands for a sync without a push. */
  const sync = async (branch?: Branch) => {
    const written = await store(await prepare(branch === undefined ? await readBranch() : branch));
    if (written.outcome !== "written") throw new Error("Nothing was stored");
    return written.value;
  };
  const rows = async () =>
    // The order of the database depends on its language.
    (await owner.select().from(repoDocuments)).toSorted((a, b) => (a.path < b.path ? -1 : 1));
  const row = async (path = ROADMAP) => (await rows()).find((found) => found.path === path);
  const requests = () => fake.control.requests({}).map(({ path }) => path);
  const downloads = () => requests().filter((path) => path.includes("/git/blobs/")).length;
  /** As a process with an older pipeline left it. */
  const makeOld = () =>
    owner.update(repoDocuments).set({ rendererVersion: OLD_VERSION, html: "<p>old</p>" });

  push(files, links);
  const steps = { push, readBranch, prepare, store, sync, rows, row, requests, downloads, makeOld };
  return { fake, lines, database, app, owner, appId, repositoryId, name, ...steps };
}
/** Forgets what was sent and rendered up to now. */
function forget(fake: Awaited<ReturnType<typeof setUp>>["fake"]) {
  fake.control.clearRequests();
  render.mockClear();
}
const byteLength = (text: string) => Buffer.byteLength(text);
const OVER_LIMIT = "x".repeat(MAX_SOURCE_BYTES + 1);

describe("the files of a repository", () => {
  test("source and HTML are stored, and of package.json only the known fields", async () => {
    const manifest = '{ "name": "demo" }';
    const roadmap = "# Next\n\n[Notes](docs/notes.md) <script>alert(1)</script>";
    const { sync, rows, readBranch, name, appId, app } = await setUp({
      [ROADMAP]: roadmap,
      "package.json": manifest,
      "docs/other.md": "Not one of the known files",
    });
    const { lastCommit, files } = await readBranch();

    expect(await sync()).toBe(2);

    const commit = present(lastCommit).sha;
    expect(await rows()).toEqual([
      {
        appId,
        path: ROADMAP,
        blobSha: files[ROADMAP]?.sha,
        byteSize: byteLength(roadmap),
        source: roadmap,
        html: expect.stringContaining(
          `https://github.com/${LOGIN}/${name}/blob/${commit}/docs/notes.md`,
        ) as unknown,
        parsed: null,
        rendererVersion: RENDERER_VERSION,
        warningCode: null,
      },
      {
        appId,
        path: "package.json",
        blobSha: files["package.json"]?.sha,
        byteSize: byteLength(manifest),
        source: '{"name":"demo"}',
        html: null,
        parsed: null,
        rendererVersion: 2,
        warningCode: null,
      },
    ]);
    const shown = await readDocuments(app, appId);
    expect(shown.map(({ path }) => path).toSorted()).toEqual([ROADMAP, "package.json"]);
    const html = shown.find(({ path }) => path === ROADMAP)?.html;
    expect(html).toContain("Notes");
    expect(html).not.toContain("script");
  });

  test("an unchanged SHA is not fetched", async () => {
    const { fake, sync, push, row, rows, requests, downloads } = await setUp({
      [ROADMAP]: "First",
      "docs/roadmap.md": "Stays",
    });
    await sync();
    const before = await rows();
    forget(fake);

    expect(await sync()).toBe(0);
    expect(requests()).toEqual(["/graphql"]);
    expect(render).not.toHaveBeenCalled();
    expect(await rows()).toEqual(before);

    push({ [ROADMAP]: "Second", "docs/roadmap.md": "Stays" });
    expect(await sync()).toBe(1);
    expect(downloads()).toBe(1);
    expect(render).toHaveBeenCalledTimes(1);
    expect(await row()).toMatchObject({ source: "Second", byteSize: 6, html: "<p>Second</p>" });
  });

  test("a sync without a push reads nothing from GitHub and leaves the files", async () => {
    const { fake, sync, rows, requests } = await setUp({ [ROADMAP]: "First" });
    await sync();
    const before = await rows();
    forget(fake);
    expect(await sync(null)).toBe(0);
    expect(requests()).toEqual([]);
    expect(render).not.toHaveBeenCalled();
    expect(await rows()).toEqual(before);
  });

  test("a file that is gone is deleted, also with the last one", async () => {
    const { sync, push, rows, fake, repositoryId } = await setUp({
      [ROADMAP]: "First",
      "package.json": "{}",
    });
    await sync();
    push({ "package.json": "{}" });
    expect(await sync()).toBe(1);
    expect((await rows()).map(({ path }) => path)).toEqual(["package.json"]);
    fake.control.putContent({ repository: repositoryId, commits: 0, files: {} });
    expect(await sync()).toBe(1);
    expect(await rows()).toEqual([]);
  });

  test("text that is parsed later does not stay with a new version of the file", async () => {
    const { sync, push, owner, row } = await setUp({ "package.json": "{}" });
    await sync();
    await owner.update(repoDocuments).set({ parsed: { name: "old" } });
    push({ "package.json": '{ "name": "new" }' });
    await sync();
    expect(await row("package.json")).toMatchObject({ parsed: null });
  });
});

describe("a file that cannot be shown", () => {
  const blobAnswers = (status: number, body?: unknown) =>
    ({ match: { kind: "blob" }, effect: { type: "answer", status, body } }) as const;

  test("over 1 MB gives a warning code", async () => {
    const { fake, sync, rows, downloads } = await setUp({
      [ROADMAP]: OVER_LIMIT,
      "docs/roadmap.md": "Small",
      "workflow/state.json": OVER_LIMIT,
    });

    expect(await sync()).toBe(3);

    const none = { source: null, html: null, rendererVersion: null, warningCode: "too_large" };
    expect(await rows()).toMatchObject([
      { path: ROADMAP, byteSize: OVER_LIMIT.length, ...none },
      { path: "docs/roadmap.md", html: "<p>Small</p>", warningCode: null },
      { path: "workflow/state.json", ...none },
    ]);
    expect(downloads()).toBe(1);
    forget(fake);
    expect(await sync()).toBe(0);
    expect(downloads()).toBe(0);
  });

  test("a file whose text is over 1 MB only as it would be stored is fetched once", async () => {
    // PostgreSQL cannot store the character 0. What replaces it has 3 bytes.
    const opened = await setUp({ [ROADMAP]: "\0".repeat(400_000) });
    const { sync, row, downloads, readBranch } = opened;
    const read = await readBranch();
    // GitHub cannot always tell that a file is binary.
    const file = { ...present(read.files[ROADMAP]), isText: true };
    const branch = { ...read, files: { ...read.files, [ROADMAP]: file } };
    expect(await sync(branch)).toBe(1);
    expect(await row()).toMatchObject({
      byteSize: 400_000,
      source: null,
      warningCode: "too_large",
    });
    expect(await sync(branch)).toBe(0);
    expect(downloads()).toBe(1);
  });

  test("a symbolic link and a binary file give a warning code, and nothing is fetched", async () => {
    const { fake, sync, rows, push, row, downloads } = await setUp(
      {
        "docs/product/prd.md": "\0PNG",
        "docs/roadmap.md": "Good",
        "docs/secret.md": "Not followed",
        "workflow/state.json": "\0".repeat(MAX_SOURCE_BYTES + 1),
      },
      { [ROADMAP]: "docs/secret.md" },
    );

    expect(await sync()).toBe(4);

    const none = { source: null, html: null, rendererVersion: null };
    expect(await rows()).toMatchObject([
      { path: ROADMAP, ...none, warningCode: "failed" },
      { path: "docs/product/prd.md", ...none, warningCode: "failed" },
      { path: "docs/roadmap.md", html: "<p>Good</p>", warningCode: null },
      { path: "workflow/state.json", ...none, warningCode: "too_large" },
    ]);
    expect(downloads()).toBe(1);
    forget(fake);
    expect(await sync()).toBe(0);
    expect(downloads()).toBe(0);

    // The same text has the same SHA, as a file and as a link.
    push({ [ROADMAP]: "docs/secret.md" });
    await sync();
    expect(await row()).toMatchObject({ source: "docs/secret.md", warningCode: null });
    push({}, { [ROADMAP]: "docs/secret.md" });
    await sync();
    expect(await row()).toMatchObject({ ...none, warningCode: "failed" });
  });

  test("a file without HTML loses its warning once it can be read", async () => {
    const path = ".devboard.yml";
    const { fake, sync, row } = await setUp({ [path]: "a: 1" });
    fake.control.addFault({ ...blobAnswers(422), times: 1 });
    await sync();
    expect(await row(path)).toMatchObject({ source: null, warningCode: "failed" });
    expect(await sync()).toBe(1);
    expect(await row(path)).toMatchObject({ source: "a: 1", warningCode: null });
  });

  test.each(["too_slow", "failed"] as const)(
    "%s: the text stays, the others are stored, and only a new version tries again",
    async (code) => {
      const { fake, sync, row, makeOld, requests } = await setUp({
        [ROADMAP]: "Hostile",
        "docs/roadmap.md": "Harmless",
      });
      render.mockResolvedValueOnce({ ok: false, code });

      expect(await sync()).toBe(2);

      const failed = { source: "Hostile", html: null, warningCode: code };
      expect(await row()).toMatchObject(failed);
      expect(await row("docs/roadmap.md")).toMatchObject({ html: "<p>Harmless</p>" });
      forget(fake);
      expect(await sync()).toBe(0);
      expect(await sync(null)).toBe(0);
      expect(render).not.toHaveBeenCalled();

      await makeOld();
      forget(fake);
      await sync(null);
      expect(await row()).toMatchObject({ html: "<p>Hostile</p>", warningCode: null });
      expect(requests()).toEqual([]);
    },
  );

  test.each([
    ["an answer that is not the file", 200, { sha: "0", size: 1, encoding: "base64", content: "" }],
    ["a refusal", 422, { message: "Refused" }],
    ["an ID that GitHub does not have, although the repository is there", 404, undefined],
  ])("%s gives a warning code, and the next read tries again", async (_, status, body) => {
    const { fake, sync, rows, row } = await setUp({ [ROADMAP]: "Bad", "docs/roadmap.md": "Good" });
    fake.control.addFault({ ...blobAnswers(status, body), times: 1 });

    expect(await sync()).toBe(2);

    expect(await rows()).toMatchObject([
      { path: ROADMAP, source: null, html: null, rendererVersion: null, warningCode: "failed" },
      { path: "docs/roadmap.md", source: "Good", warningCode: null },
    ]);
    // Without a push there is no ID to ask for.
    expect(await sync(null)).toBe(0);
    expect(await sync()).toBe(1);
    expect(await row()).toMatchObject({ source: "Bad", html: "<p>Bad</p>", warningCode: null });
  });

  test("a failure that is not the file's own ends the read, and all old files stay", async () => {
    const { fake, sync, push, rows, readBranch, prepare, repositoryId } = await setUp({
      [ROADMAP]: "First",
    });
    await sync();
    const before = await rows();
    push({ [ROADMAP]: "Second" });
    const branch = await readBranch();
    fake.control.addFault({ ...blobAnswers(403, { message: "No" }), times: 1 });
    await expect(prepare(branch)).rejects.toMatchObject({ code: "forbidden" });
    fake.control.removeRepository({ id: repositoryId });
    await expect(prepare(branch)).rejects.toMatchObject({ code: "not_found" });
    expect(await rows()).toEqual(before);
  });
});

const nested = (depth: number) => "[".repeat(depth) + "]".repeat(depth);
const MARKER = "never stored";
/** 215 characters: npm allows one less. */
const LONG_NAME = MARKER + "x".repeat(215 - MARKER.length);

/** Only this is stored of the text, and the file is not fetched again. */
async function expectKept(path: string, text: string, kept: object) {
  const { sync, row, fake, downloads } = await setUp({ [path]: text });
  await sync();
  const { source, warningCode } = present(await row(path));
  expect(JSON.parse(present(source))).toEqual(kept);
  expect(warningCode).toBeNull();
  forget(fake);
  expect(await sync()).toBe(0);
  expect(await sync(null)).toBe(0);
  expect(downloads()).toBe(0);
}

/** The file has a warning code, nothing of its text gets out, and the sync goes on. */
async function expectRefusal(path: string, text: string) {
  const { sync, row, fake, downloads, prepare, readBranch, lines } = await setUp({
    [path]: text,
    [ROADMAP]: "Good",
  });
  expect(inspect(await prepare(await readBranch()), { depth: null })).not.toContain(MARKER);
  expect(await sync()).toBe(2);
  expect(await row(path)).toMatchObject({ source: null, warningCode: "failed" });
  expect(await row()).toMatchObject({ html: "<p>Good</p>" });
  expect(lines.join()).not.toContain(MARKER);
  // The answer is known for this text, so it is not fetched again.
  forget(fake);
  expect(await sync()).toBe(0);
  expect(downloads()).toBe(0);
}

/** As the first version of this code stored it: the whole text, without a version. */
async function withWholeText(path: string, text: string) {
  const opened = await setUp({ [path]: text });
  await opened.sync();
  await opened.owner
    .update(repoDocuments)
    .set({ source: text, rendererVersion: null, warningCode: null });
  forget(opened.fake);
  return opened;
}

describe("package.json", () => {
  const PATH = "package.json";
  const more = { scripts: { build: MARKER }, dependencies: { [MARKER]: "1" }, author: MARKER };

  test.each([
    [
      { ...more, name: "@demo/app", private: true },
      { name: "@demo/app", private: true },
    ],
    [{ ...more, private: false }, { private: false }],
    // T-085 decides which names a registry can have.
    [{ ...more, name: "Not A Name" }, { name: "Not A Name" }],
    [{ name: "x".repeat(214) }, { name: "x".repeat(214) }],
    [more, {}],
  ])("only the fields that DevBoard needs are stored: %j", (manifest, kept) =>
    expectKept(PATH, JSON.stringify(manifest), kept),
  );

  test.each([
    ["no JSON", `{ "name": "${MARKER}" `],
    ["a list", `["${MARKER}"]`],
    ["null", "null"],
    ["a name that is no text", `{ "name": ["${MARKER}"] }`],
    ["a name that is too long", JSON.stringify({ name: LONG_NAME })],
    ["a name with a control character", JSON.stringify({ name: `../../${MARKER}\0?#` })],
    ["`private` that is neither true nor false", `{ "name": "${MARKER}", "private": "yes" }`],
    ["10,000 nested lists", `{ "name": "${MARKER}", "x": ${nested(10_000)} }`],
    ["lists as deep as a file of 1 MB can have them", nested(MAX_SOURCE_BYTES / 2)],
  ])("%s gives a warning code, and none of it gets out", (_, text) => expectRefusal(PATH, text));

  test("lists that are not very deep are no reason for a warning", async () => {
    const { sync, row } = await setUp({ [PATH]: `{ "name": "demo", "x": ${nested(50)} }` });
    await sync();
    expect(await row(PATH)).toMatchObject({ source: '{"name":"demo"}', warningCode: null });
  });

  const whole = JSON.stringify({ ...more, name: "demo" });
  test.each(["with", "without"])(
    "a row that holds more fields is replaced without a request, %s a push of other files",
    async (push) => {
      const { sync, row, requests, downloads, readBranch, fake } = await withWholeText(PATH, whole);
      const branch = push === "with" ? await readBranch() : null;
      forget(fake);
      expect(await sync(branch)).toBe(1);
      expect(await row(PATH)).toMatchObject({ source: '{"name":"demo"}', warningCode: null });
      expect(downloads()).toBe(0);
      expect(requests()).toEqual([]);
      expect(await sync(branch)).toBe(0);
    },
  );

  test("an old text that is not valid is removed too", async () => {
    const { sync, row } = await withWholeText(PATH, `{ "name": "${MARKER}" `);
    expect(await sync(null)).toBe(1);
    expect(await row(PATH)).toMatchObject({ source: null, warningCode: "failed" });
    expect(await sync(null)).toBe(0);
  });

  test("with another list of fields the file is fetched again, because the text lacks them", async () => {
    const { sync, row, owner, downloads, fake } = await setUp({ [PATH]: '{ "name": "demo" }' });
    await sync();
    await owner.update(repoDocuments).set({ source: "{}", rendererVersion: 1 });
    forget(fake);
    expect(await sync(null)).toBe(0);
    expect(await sync()).toBe(1);
    expect(downloads()).toBe(1);
    expect(await row(PATH)).toMatchObject({ source: '{"name":"demo"}', rendererVersion: 2 });
  });
});

describe("pyproject.toml", () => {
  const PATH = "pyproject.toml";
  const more = `description = "${MARKER}"\nversion = "1"\n[tool.x]\ny = ["${MARKER}"]\n`;
  const named = { project: { name: "demo" } };
  const LIMIT = 256 * 1_024;
  const valid = 'project.name = "demo"\n#';

  test.each([
    ["the name, and nothing beside it", `[project]\nname = "demo"\n${more}`, named],
    ["no name", `[project]\n${more}`, { project: {} }],
    ["no project, as for a tool alone", `[tool.x]\nname = "${MARKER}"`, {}],
    ["an empty file", "", {}],
    ["a 64-bit number", '[project]\nname = "demo"\nx = 9007199254740993', named],
    ["a very long line, in a file of just 256 KB", valid.padEnd(LIMIT, "x"), named],
    ["keys of the prototype", `[__proto__.project]\nname = "${MARKER}"`, {}],
    ["keys of the constructor", `[constructor.prototype.project]\nname = "${MARKER}"`, {}],
    ["prototype keys in the project", `[project.__proto__]\nname = "${MARKER}"`, { project: {} }],
  ])("only the name is stored: %s", async (_, text, kept) => {
    await expectKept(PATH, text, kept);
    expect({}).not.toHaveProperty("project");
  });

  test.each([
    ["no TOML", `[project\nname = "${MARKER}"`],
    ["a name that is given twice", `[project]\nname = "${MARKER}"\nname = "${MARKER}"`],
    ["a name that is no text", `[project]\nname = ["${MARKER}"]`],
    ["a name that is too long", `project.name = "${LONG_NAME}"`],
    ["a name with a control character", `project.name = "${MARKER}\\n"`],
    ["a project that is no table", `project = "${MARKER}"`],
    ["a very long line without an end", `project = "${MARKER}${"x".repeat(LIMIT - 100)}`],
    ["10,000 nested lists", `x = ${nested(10_000)}\n[project]\nname = "${MARKER}"`],
    ["500 nested lists", `x = ${nested(500)}\n[project]\nname = "${MARKER}"`],
    ["a key as deep as 256 KB allow", `${"a.".repeat(LIMIT / 2 - 50)}a = "${MARKER}"`],
  ])("%s gives a warning code, and none of it gets out", (_, text) => expectRefusal(PATH, text));

  test.each([
    ["a valid file", valid.padEnd(LIMIT + 1, "x")],
    ["a valid file with fewer characters than bytes", valid.padEnd(LIMIT - 100, "é")],
    ["a key of 1 MB", `${"a.".repeat(MAX_SOURCE_BYTES / 2 - 50)}a = "${MARKER}"`],
    ["a table header of 1 MB", `[${"a.".repeat(MAX_SOURCE_BYTES / 2 - 50)}a]`],
  ])("over 256 KB, %s is refused before it is parsed", async (_, text) => {
    vi.mocked(toml.parse).mockClear();
    await expectRefusal(PATH, text);
    expect(toml.parse).not.toHaveBeenCalled();
  });

  test("a whole text of an older version is replaced without a request", async () => {
    const text = `[project]\nname = "demo"\n${more}`;
    const { sync, row, requests } = await withWholeText(PATH, text);
    expect(await sync(null)).toBe(1);
    expect(await row(PATH)).toMatchObject({ source: JSON.stringify(named), warningCode: null });
    expect(requests()).toEqual([]);
  });
});

describe("a new version of the pipeline", () => {
  test("a new renderer_version renders again without a request", async () => {
    const files = { [ROADMAP]: "[Notes](docs/notes.md)", "package.json": "{}" };
    const { fake, sync, row, makeOld, requests, name } = await setUp(files);
    await sync();
    await makeOld();
    forget(fake);

    expect(await sync(null)).toBe(1);

    expect(requests()).toEqual([]);
    expect(render).toHaveBeenCalledTimes(1);
    const link = `https://github.com/${LOGIN}/${name}/blob/HEAD/docs/notes.md`;
    expect(await row()).toMatchObject({
      html: expect.stringContaining(link) as unknown,
      rendererVersion: RENDERER_VERSION,
    });
    expect(await row("package.json")).toMatchObject({ rendererVersion: OLD_VERSION });
  });

  test("after a push, the stored text is rendered again and not fetched", async () => {
    const { fake, sync, row, makeOld, downloads, readBranch } = await setUp({
      [ROADMAP]: "[Notes](docs/notes.md)",
    });
    await sync();
    await makeOld();
    forget(fake);
    expect(await sync()).toBe(1);
    expect(downloads()).toBe(0);
    const { html } = present(await row());
    expect(html).toContain(`/blob/${present((await readBranch()).lastCommit).sha}/docs/notes.md`);
  });

  /** The versions of the three rows differ: old, none after a failure, and current. */
  async function withReleases() {
    const opened = await setUp();
    const { owner, appId } = opened;
    const release = (id: number, more: Partial<typeof releases.$inferInsert>) => ({
      ...{ appId, publishedAt: new Date(0), isPrerelease: false, url: "" },
      ...{ githubReleaseId: id, tag: `v${id}`, ...more },
    });
    await owner
      .insert(releases)
      .values([
        release(1, { notesSource: "[A](a.md)", rendererVersion: OLD_VERSION }),
        release(2, { notesSource: "Slow", warningCode: "too_slow" }),
        release(3, { notesSource: "New", rendererVersion: RENDERER_VERSION }),
        release(4, { warningCode: "too_large" }),
      ]);
    const { githubReleaseId, notesHtml, rendererVersion, warningCode } = releases;
    const stored = () =>
      owner
        .select({ notesHtml, rendererVersion, warningCode })
        .from(releases)
        .orderBy(githubReleaseId);
    forget(opened.fake);
    return { ...opened, stored };
  }
  const current = { rendererVersion: RENDERER_VERSION, warningCode: null };

  test("a new renderer_version renders stored release notes again without a request", async () => {
    const { sync, stored, requests, name } = await withReleases();

    // Release notes are no files.
    expect(await sync(null)).toBe(0);

    expect(await stored()).toEqual([
      {
        ...current,
        notesHtml: expect.stringContaining(`/${LOGIN}/${name}/blob/v1/a.md`) as unknown,
      },
      { ...current, notesHtml: "<p>Slow</p>" },
      { ...current, notesHtml: null },
      { rendererVersion: null, notesHtml: null, warningCode: "too_large" },
    ]);
    expect(requests()).toEqual([]);
    expect(render).toHaveBeenCalledTimes(2);
    await sync(null);
    expect(render).toHaveBeenCalledTimes(2);
  });

  test("notes that fail again are tried once for each version", async () => {
    const { sync, stored } = await withReleases();
    render.mockResolvedValueOnce({ ok: false, code: "failed" });
    render.mockResolvedValueOnce({ ok: false, code: "too_slow" });
    await sync(null);
    expect(await stored()).toMatchObject([
      { notesHtml: null, warningCode: "failed" },
      { notesHtml: null, warningCode: "too_slow" },
      {},
      {},
    ]);
    render.mockClear();
    await sync(null);
    expect(render).not.toHaveBeenCalled();
  });

  test("notes that the same sync has replaced keep their new HTML", async () => {
    const { owner, prepare, store, stored } = await withReleases();
    const prepared = await prepare(null);
    await owner
      .update(releases)
      .set({ notesSource: "Edited", notesHtml: "<p>Edited</p>", warningCode: null })
      .where(eq(releases.githubReleaseId, 2));
    await store(prepared);
    expect((await stored())[1]).toMatchObject({ notesHtml: "<p>Edited</p>" });
  });
});

describe("the transaction", () => {
  test("documents are stored only inside the transaction of the store, and not after a deletion", async () => {
    const { database, app, prepare, readBranch, store, rows } = await setUp({ [ROADMAP]: "First" });
    const prepared = await prepare(await readBranch());
    expect(await rows()).toEqual([]);

    const error = new Error("A later part of the store failed");
    const undone = writeWithLock(app, LOCK, async (transaction) => {
      expect(await storeDocuments(transaction, prepared)).toBe(1);
      // Not visible outside, so nothing was committed.
      expect(await rows()).toEqual([]);
      throw error;
    });
    await expect(undone).rejects.toBe(error);
    expect(await rows()).toEqual([]);

    expect(await race.deletionFirst(database, () => store(prepared))).toEqual({
      writer: { status: "fulfilled", value: { outcome: "refused", reason: "unconfigured" } },
      tablesWithRows: [],
    });
  });

  test("a deletion waits for documents that are being written, and removes them", async () => {
    const { database, prepare, readBranch, store } = await setUp({ [ROADMAP]: "First" });
    const prepared = await prepare(await readBranch());
    expect(await race.writerFirst(database, repoDocuments, () => store(prepared))).toEqual({
      writer: { status: "fulfilled", value: { outcome: "written", value: 1 } },
      tablesWithRows: [],
    });
  });

  test("two syncs at once: the later store decides, also about a file that it found unchanged", async () => {
    const { push, prepare, readBranch, store, sync, row, rows } = await setUp({
      [ROADMAP]: "First",
    });
    await sync();
    push({ [ROADMAP]: "Second", "docs/roadmap.md": "New" });
    const other = await prepare(await readBranch());
    // The push is taken back.
    push({ [ROADMAP]: "First" });
    const later = await prepare(await readBranch());

    expect(await store(other)).toMatchObject({ value: 2 });
    expect(await store(later)).toMatchObject({ value: 2 });

    expect(await row()).toMatchObject({ source: "First", html: "<p>First</p>" });
    expect(await rows()).toHaveLength(1);
  });

  test("a file that another sync has replaced or deleted is not rendered back", async () => {
    const { push, prepare, sync, row, rows, makeOld, store } = await setUp({
      [ROADMAP]: "First",
      "docs/roadmap.md": "Deleted meanwhile",
    });
    await sync();
    await makeOld();
    const rendered = await prepare(null);
    push({ [ROADMAP]: "Second" });
    await sync();
    expect(await store(rendered)).toMatchObject({ value: 0 });
    expect(await row()).toMatchObject({ source: "Second", html: "<p>Second</p>" });
    expect(await rows()).toHaveLength(1);
  });

  test("the same file of another app is not taken for this one, whose links differ", async () => {
    const { database, owner, sync, name } = await setUp({ [ROADMAP]: "[Notes](a.md)" });
    const other = await insertApp(database);
    await sync();
    // Only the app tells the two apart.
    const html = `<p><a href="https://github.com/${LOGIN}/other/blob/HEAD/a.md">Notes</a></p>`;
    await owner.update(repoDocuments).set({ appId: other, html });
    expect(await sync()).toBe(1);
    const { appId } = repoDocuments;
    const [own] = await owner.select().from(repoDocuments).where(ne(appId, other));
    expect(present(own).html).toContain(`/${LOGIN}/${name}/blob/`);
  });

  test("only the files and notes of this app change", async () => {
    const opened = await setUp({ [ROADMAP]: "Same" });
    const { fake, database, owner, sync, push, appId, row, makeOld } = opened;
    const other = await insertApp(database);
    await sync();
    // The same file and the same release, so that only the app tells them apart.
    await owner.insert(repoDocuments).values({ ...present(await row()), appId: other });
    const release = { publishedAt: new Date(0), isPrerelease: false, url: "https://github.com/" };
    await owner.insert(releases).values(
      [appId, other].map((id) => ({
        ...release,
        appId: id,
        githubReleaseId: 1,
        tag: "v1",
        notesSource: "Same",
      })),
    );
    await makeOld();
    const ofOther = () =>
      Promise.all([
        owner.select().from(repoDocuments).where(eq(repoDocuments.appId, other)),
        owner.select().from(releases).where(eq(releases.appId, other)),
      ]);
    const before = await ofOther();
    forget(fake);

    expect(await sync(null)).toBe(1);
    expect(render).toHaveBeenCalledTimes(2);
    push({ [ROADMAP]: "Changed" });
    expect(await sync()).toBe(1);
    push({});
    expect(await sync()).toBe(1);

    expect(await ofOther()).toEqual(before);
    expect(await owner.$count(repoDocuments)).toBe(1);
    expect(await readDocuments(database.app, appId)).toEqual([]);
  });

  test("the store of a sync writes the files, but none of an app that was hidden or purged", async () => {
    const opened = await setUp({ [ROADMAP]: "First" });
    const { app, owner, appId, prepare, readBranch, rows } = opened;
    const unchanged = { isChanged: false } as const;
    const result: SyncResult = {
      repository: unchanged,
      issues: { probe: unchanged, changedSince: null, items: [] },
      releases: unchanged,
    };
    const start = present(await readSyncStart(app, appId));
    const prepared = await prepare(await readBranch());
    const store = () =>
      storeSync(app, start, result, async (transaction) => {
        await storeDocuments(transaction, prepared);
      });

    await owner.update(apps).set({ visibility: "hidden", hiddenAt: new Date(0) });
    expect(await store()).toMatchObject({ outcome: "discarded", reason: "app_hidden" });
    expect(await rows()).toEqual([]);

    await owner.update(apps).set({ visibility: "visible", hiddenAt: null });
    expect(await store()).toEqual({ outcome: "stored" });
    expect(await rows()).toMatchObject([{ path: ROADMAP, html: "<p>First</p>" }]);

    await owner.delete(apps);
    expect(await store()).toMatchObject({ outcome: "discarded", reason: "app_gone" });
    expect(await rows()).toEqual([]);
  });
});
