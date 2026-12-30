import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { releases, repoDocuments } from "@/platform/db/schema";
import { JOBS } from "@/platform/jobs";
import { renderMarkdown, RENDERER_VERSION, type MarkdownResult } from "@/platform/markdown";
import type * as Thread from "@/platform/markdown/thread";
import { ago, DAY, HOUR, SCHEDULED, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";

/*
 * What a sync does with texts that need long: it parses for 60 seconds, stores what it has, and leaves the rest
 * to the next sync. Each fake parse takes its time from the clock of the worker, so nothing here waits.
 */

const parse = vi.hoisted(() => vi.fn<(source: string) => Promise<MarkdownResult>>());
vi.mock("@/platform/markdown/thread", async (importOriginal) => ({
  ...(await importOriginal<typeof Thread>()),
  renderInProcess: parse,
}));

const postgres = setupPostgres();
const FILES = [
  "ROADMAP.md",
  "docs/roadmap.md",
  "docs/product/roadmap.md",
  "docs/product/prd.md",
  "docs/ux/user-journeys.md",
  "docs/design/ux-spec.md",
] as const;
const NOTES = 10;
/** The limit of a parse, and the end of its process. */
const SLOW_MS = 5_050;
/** So many slow texts begin within 60 seconds. */
const IN_BUDGET = 12;
const NOT_PARSED = { html: null, rendererVersion: null, warningCode: null };
const TOO_SLOW = { html: null, rendererVersion: RENDERER_VERSION, warningCode: "too_slow" };

let world: SyncWorld;
let now = 0;
let slowMs = SLOW_MS;
beforeEach(async () => {
  now = 0;
  slowMs = SLOW_MS;
  parse.mockReset().mockImplementation((source) => {
    if (!source.startsWith("slow")) {
      now += 10;
      return Promise.resolve({ ok: true, html: `<p>${source}</p>` } as MarkdownResult);
    }
    now += slowMs;
    return Promise.resolve({ ok: false, code: "too_slow" });
  });
  world = await startSyncWorld(postgres, 2);
  vi.spyOn(world.context.clock, "now").mockImplementation(() => now);
});

/** What was parsed since the last call. */
function parsed(): string[] {
  const sources = parse.mock.calls.map(([source]) => source);
  parse.mockClear();
  return sources;
}
let commits = 0;
/** GitHub has these texts from now on. `null` leaves the files or the releases as they are. */
function push(files: ((path: string) => string) | null, notes: ((index: number) => string) | null) {
  commits += 1;
  world.content({
    ...(files && {
      files: Object.fromEntries(FILES.map((path) => [path, files(path)])),
      commits,
    }),
    ...(notes && {
      // The first is the newest.
      releases: Array.from({ length: NOTES }, (_, index) => ({
        tag: `v${NOTES - index}`,
        body: notes(index),
        createdAt: new Date(Date.UTC(2026, 11, 20 - index)).toISOString(),
      })),
    }),
  });
}
async function sync(index = 0, due: Parameters<SyncWorld["makeDue"]>[0] = {}): Promise<string[]> {
  await world.makeDue(due, index);
  const before = Number((await world.row(index)).lastSyncedAt);
  await world.run(SCHEDULED, { index });
  const row = await world.row(index);
  expect(row).toMatchObject({ lastErrorCode: null, consecutiveFailures: 0 });
  expect(Number(row.lastSyncedAt)).toBeGreaterThan(before);
  return parsed();
}
const documentsNow = () =>
  world.owner
    .select({
      path: repoDocuments.path,
      source: repoDocuments.source,
      html: repoDocuments.html,
      rendererVersion: repoDocuments.rendererVersion,
      warningCode: repoDocuments.warningCode,
    })
    .from(repoDocuments)
    .orderBy(asc(repoDocuments.path));
const notesNow = () =>
  world.owner
    .select({
      source: releases.notesSource,
      html: releases.notesHtml,
      rendererVersion: releases.rendererVersion,
      warningCode: releases.warningCode,
    })
    .from(releases)
    .orderBy(asc(releases.publishedAt));

describe("more slow texts than one sync has time for", () => {
  beforeEach(() =>
    push(
      (path) => `slow ${path}`,
      (index) => (index < 9 ? `slow ${index}` : "fine"),
    ),
  );

  test("files come first, and what is left is stored as not parsed, not as failed", async () => {
    const sources = await sync();

    expect(sources).toHaveLength(IN_BUDGET);
    expect(sources.slice(0, FILES.length).toSorted()).toEqual(
      FILES.map((path) => `slow ${path}`).toSorted(),
    );
    expect((await documentsNow()).map(({ warningCode }) => warningCode)).toEqual(
      FILES.map(() => "too_slow"),
    );
    const notes = await notesNow();
    expect(notes[0]).toEqual({ source: "fine", ...NOT_PARSED });
    expect(notes.filter(({ rendererVersion }) => rendererVersion === null)).toHaveLength(
      FILES.length + NOTES - IN_BUDGET,
    );
    expect(notes.at(-1)).toEqual({ source: "slow 0", ...TOO_SLOW });
  });

  test("the app is synced, and comes at its usual slot", async () => {
    await sync();
    const { nextSyncAt } = await world.row();
    push(
      (path) => path,
      (index) => `fine ${index}`,
    );
    await sync(1);
    const usual = (await world.row(1)).nextSyncAt;
    // The slots of two apps differ by less than one interval.
    expect(Math.abs(Number(nextSyncAt) - Number(usual))).toBeLessThan(HOUR / 4);
    expect(Number(nextSyncAt)).toBeGreaterThan(Date.now());
  });

  test("a sync that finds nothing new goes on with them, and the third has nothing to do", async () => {
    const first = await sync();
    const second = await sync();

    expect(second).toHaveLength(FILES.length + NOTES - IN_BUDGET);
    expect(second.filter((source) => first.includes(source))).toEqual([]);
    const notes = await notesNow();
    expect(notes[0]).toEqual({
      source: "fine",
      html: "<p>fine</p>",
      rendererVersion: RENDERER_VERSION,
      warningCode: null,
    });
    expect(notes.slice(1)).toEqual(
      Array.from({ length: 9 }, (_, index) => ({ source: `slow ${8 - index}`, ...TOO_SLOW })),
    );
    expect(await sync()).toEqual([]);
  });
});

test("a sync that mostly waits for the texts of others stops in time to store what it has", async () => {
  push(
    (path) => `slow ${path}`,
    (index) => `slow ${index}`,
  );
  const place = { owner: "octo", repo: "other", ref: "main", path: "" };
  const parseSlowly = present(parse.getMockImplementation());
  // Behind each of its texts, those of the three other workers come first. Together they take 20 seconds.
  parse.mockImplementation((source) => {
    if (source === "other") {
      now += 20_000;
      return Promise.resolve({ ok: false, code: "too_slow" });
    }
    void renderMarkdown("other", place, undefined);
    return parseSlowly(source);
  });

  const tried = (await sync()).filter((source) => source !== "other");

  expect(now).toBeLessThan(JOBS.appSync.deadlineSeconds * 1_000 - 2 * 20_000);
  // Every 25 seconds one, until 200 seconds are over.
  expect(tried).toHaveLength(8);
  const left = (await notesNow()).filter(({ rendererVersion }) => rendererVersion === null);
  expect(left).toHaveLength(FILES.length + NOTES - 8);
  for (const note of left) expect(note).toMatchObject(NOT_PARSED);
});

test("no text is skipped twice in a row, although every text changes before every sync", async () => {
  const tried: string[][] = [];
  for (let round = 0; round < 6; round += 1) {
    push(
      (path) => `slow ${path} ${round}`,
      (index) => `slow note-${index} ${round}`,
    );
    // A full pass, because GitHub shows no second push within one second.
    tried.push(
      (await sync(0, { lastFullSyncAt: ago(2 * DAY) })).map((source) =>
        source.replace(/ \d+$/, ""),
      ),
    );
  }
  const all = [...FILES.map((path) => `slow ${path}`)].concat(
    Array.from({ length: NOTES }, (_, index) => `slow note-${index}`),
  );
  for (let round = 1; round < tried.length; round += 1) {
    const both = new Set([...(tried[round - 1] ?? []), ...(tried[round] ?? [])]);
    expect(
      all.filter((text) => !both.has(text)),
      `syncs ${round - 1} and ${round}`,
    ).toEqual([]);
  }
});

test("a note is parsed once in three syncs, also a slow one, while the list changes each time", async () => {
  const notes = (round: number) => (index: number) =>
    index === 0 ? `fine ${round}` : index === 1 ? "slow" : `same ${index}`;
  push((path) => path, notes(0));
  const first = await sync();
  expect(first.filter((source) => source === "slow")).toHaveLength(1);

  for (const round of [1, 2]) {
    push(null, notes(round));
    expect(await sync()).toEqual([`fine ${round}`]);
  }
  expect((await notesNow()).at(-2)).toEqual({ source: "slow", ...TOO_SLOW });
});

test("the notes of a new list are not parsed twice in one sync after a new version of the pipeline", async () => {
  push(
    (path) => path,
    (index) => `note ${index}`,
  );
  await sync();
  await world.owner.update(releases).set({ rendererVersion: RENDERER_VERSION - 1 });
  push(null, (index) => (index === 0 ? "new" : `note ${index}`));

  expect((await sync()).toSorted()).toEqual([
    "new",
    ...Array.from({ length: 9 }, (_, index) => `note ${index + 1}`),
  ]);
});

test("a skipped text keeps the HTML of an older pipeline until its turn", async () => {
  push(
    (path) => `slow ${path}`,
    (index) => `slow ${index}`,
  );
  await sync();
  await sync();
  const old = { rendererVersion: RENDERER_VERSION - 1, warningCode: null };
  await world.owner.update(releases).set({ ...old, notesHtml: "<p>old</p>" });
  await world.owner.update(repoDocuments).set({ ...old, html: "<p>old</p>" });

  // Also with a new list, of which only the first note is another one.
  push(null, (index) => (index === 0 ? "new" : `slow ${index}`));
  // The new one takes no time worth counting.
  expect(await sync()).toHaveLength(IN_BUDGET + 1);

  const kept = (await notesNow()).filter(({ html }) => html === "<p>old</p>");
  expect(kept).toHaveLength(FILES.length + NOTES - IN_BUDGET - 1);
  for (const note of kept) expect(note.rendererVersion).toBe(RENDERER_VERSION - 1);
  await sync();
  expect((await notesNow()).filter(({ html }) => html === "<p>old</p>")).toEqual([]);
});

describe("files that are left, on a machine that needs 20 seconds to end a parse", () => {
  const OLD = { html: "<p>old</p>", rendererVersion: RENDERER_VERSION - 1, warningCode: null };
  beforeEach(async () => {
    slowMs = 20_000;
    push((path) => `slow ${path}`, null);
    await sync();
  });
  const left = async () =>
    (await documentsNow()).filter(({ rendererVersion }) => rendererVersion !== RENDERER_VERSION);

  test("new ones have their source, and the next sync goes on with them", async () => {
    const files = await left();
    expect(files).toHaveLength(FILES.length - 3);
    for (const { path, ...file } of files) {
      expect(file).toEqual({ source: `slow ${path}`, ...NOT_PARSED });
    }
    expect((await sync()).toSorted()).toEqual(files.map(({ source }) => source).toSorted());
    expect(await left()).toEqual([]);
  });

  test.each([
    ["nobody pushed", {}],
    ["all files are read again", { lastFullSyncAt: ago(2 * DAY) }],
  ])("known ones keep the HTML of an older pipeline when %s", async (_name, due) => {
    await sync();
    await world.owner.update(repoDocuments).set(OLD);

    expect(await sync(0, due)).toHaveLength(3);
    const files = await left();
    expect(files).toHaveLength(FILES.length - 3);
    for (const { path, ...file } of files) expect(file).toEqual({ source: `slow ${path}`, ...OLD });
  });
});

test("two apps take turns, so each has one text in the queue at most", async () => {
  push(
    (path) => `a ${path}`,
    (index) => `a ${index}`,
  );
  world.content(
    {
      releases: Array.from({ length: NOTES }, (_, index) => ({
        tag: `v${index}`,
        body: `b ${index}`,
      })),
    },
    1,
  );
  // Both are in the queue before the first parse ends.
  const { promise: open, resolve } = Promise.withResolvers<void>();
  parse.mockImplementation(async (source) => {
    await open;
    // Longer than what a sync does between two texts.
    await new Promise((done) => setTimeout(done, 50));
    return { ok: false, code: "failed", source } as MarkdownResult;
  });
  await world.makeDue({ lastFullSyncAt: ago(HOUR) }, 1);
  const both = Promise.all([world.run(SCHEDULED), world.run(SCHEDULED, { index: 1 })]);
  await new Promise((done) => setTimeout(done, 1_500));
  resolve();
  await both;

  const apps = parsed().map((source) => source.charAt(0));
  const begin = Math.max(apps.indexOf("a"), apps.indexOf("b"));
  const end = Math.min(apps.lastIndexOf("a"), apps.lastIndexOf("b"));
  const shared = apps.slice(begin, end).join("");
  expect(shared.length).toBeGreaterThan(NOTES);
  expect(shared).not.toContain("bb");
  expect(shared).not.toContain("aa");
});
