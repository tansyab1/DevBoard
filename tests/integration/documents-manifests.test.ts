import { inspect } from "node:util";
import * as toml from "smol-toml";
import { describe, expect, test, vi } from "vitest";
import { repoDocuments } from "@/platform/db/schema";
import * as markdown from "@/platform/markdown";
import { forget, ROADMAP, setUp } from "./support/documents";
import { present } from "./support/schema";

// The real pipeline, whose calls are counted.
vi.mock("@/platform/markdown", async (importOriginal) => {
  const original = await importOriginal<typeof markdown>();
  return { ...original, renderMarkdown: vi.fn(original.renderMarkdown) };
});
vi.mock("smol-toml", { spy: true });
const { MAX_SOURCE_BYTES } = markdown;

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
