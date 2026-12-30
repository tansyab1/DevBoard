import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { startSyncRun } from "@/features/sync/application";
import { writeWithLock } from "@/platform/db/instance-lock";
import { releases, repoDocuments } from "@/platform/db/schema";
import { JobFailure, type JobContext } from "@/platform/jobs";
import type { MarkdownResult } from "@/platform/markdown";
import type * as Thread from "@/platform/markdown/thread";
import { SHARED, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { LOCK, queue, UNTIL } from "./support/jobs";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";

/** Each parse by its source, and how it ends. */
const parse = vi.hoisted(() => vi.fn<(source: string) => Promise<MarkdownResult>>());
vi.mock("@/platform/markdown/thread", async (importOriginal) => ({
  ...(await importOriginal<typeof Thread>()),
  renderInProcess: parse,
}));

const postgres = setupPostgres();
const FILE = "# Product";
const NOTES = ["Notes 1", "Notes 2", "Notes 3"];
const DONE: MarkdownResult = { ok: false, code: "failed" };

let world: SyncWorld;
beforeEach(async () => {
  parse.mockReset().mockResolvedValue(DONE);
  world = await startSyncWorld(postgres);
  world.content({
    files: { "docs/product/prd.md": FILE },
    releases: NOTES.map((body, index) => ({ tag: `v${index}`, body })),
    commits: 1,
  });
  await writeWithLock(world.app, LOCK, (transaction) =>
    startSyncRun(transaction, { kind: "refresh_app", appIds: [world.appIdOf()] }),
  );
});

/** From this source on, a parse ends only with `release()`. */
function holdFrom(source: string, onStart: () => void = () => {}) {
  const held = Promise.withResolvers<MarkdownResult>();
  const release = () => held.resolve(DONE);
  onTestFinished(release);
  parse.mockImplementation((text) => {
    if (text !== source) return Promise.resolve(DONE);
    onStart();
    return held.promise;
  });
  return release;
}
const parsed = () => parse.mock.calls.map(([source]) => source);

const everything = async () => ({
  app: await world.row(),
  releases: await world.owner.select().from(releases),
  documents: await world.owner.select().from(repoDocuments),
  items: await world.runItems(),
  events: await world.events(),
});

async function expectTimeout(): Promise<void> {
  expect(await world.row()).toMatchObject({
    ...{ lastSyncedAt: null, consecutiveFailures: 1, lastErrorCode: "timeout" },
  });
  expect(await world.owner.select().from(repoDocuments)).toEqual([]);
  expect(await world.owner.select().from(releases)).toEqual([]);
  expect(await world.runItems()).toMatchObject([
    { run: "completed", status: "failed", errorCode: "timeout" },
  ]);
}

test.each([
  { text: "a file", source: FILE },
  { text: "the notes of a release", source: "Notes 1" },
])(
  "the deadline during the parse of $text ends the sync with timeout, and nothing is stored",
  async ({ source }) => {
    const deadline = new AbortController();
    const release = holdFrom(source, () => deadline.abort(new JobFailure("timeout")));
    await expect(world.run(SHARED, { signal: deadline.signal })).rejects.toThrow("timeout");
    await expectTimeout();
    release();
    await vi.waitFor(() => expect(parsed().at(-1)).toBe(source));
  },
);

test("a deadline before the commit rolls back what the sync has written", async () => {
  const deadline = new AbortController();
  const { signal } = deadline;
  const handler = present(world.handlers.find(({ job }) => job.queue === SHARED));
  const run = handler.run(
    { appId: world.appIdOf() },
    {
      ...{ jobId: crypto.randomUUID(), signal },
      write: (db, lock, write) =>
        writeWithLock(db, lock, async (transaction, state) => {
          const value = await write(transaction, state);
          deadline.abort(new JobFailure("timeout"));
          signal.throwIfAborted();
          return value;
        }),
    },
  );
  await expect(run).rejects.toThrow("timeout");
  await expectTimeout();
});

describe("with the real queue", () => {
  /** How many syncs of the app have started, and how many ran at once. */
  async function work(
    limits: { deadlineSeconds: number; expireInSeconds: number },
    writeOf: (context: JobContext) => JobContext["write"] = ({ write }) => write,
  ) {
    const handler = present(world.handlers.find(({ job }) => job.queue === SHARED));
    const count = { started: 0, running: 0, atOnce: 0 };
    await world.jobs.work({
      job: { ...handler.job, ...limits },
      run: async (data, context) => {
        count.started += 1;
        count.running += 1;
        count.atOnce = Math.max(count.atOnce, count.running);
        const write = writeOf(context);
        await handler.run(data, { ...context, write }).finally(() => void (count.running -= 1));
      },
    });
    return count;
  }
  const send = () => queue(world.jobs, world.app, world.appIdOf());
  const expectStates = (states: readonly string[]) =>
    vi.waitFor(async () => {
      expect((await world.queued(SHARED)).map(({ state }) => state)).toEqual(states);
    }, UNTIL);

  test("a parse does not hold a sync past its end, so the next sync of the app starts after it", async () => {
    holdFrom("Notes 1");
    const count = await work({ deadlineSeconds: 1, expireInSeconds: 5 });
    await send();
    await vi.waitUntil(() => count.started === 1, UNTIL);
    await send();

    await expectStates(["failed", "failed"]);

    expect(count).toMatchObject({ started: 2, atOnce: 1 });
    expect(world.logged.join("")).not.toContain("ignored its signal");
  });

  test("a sync that gets to its write after its end changes nothing of what the next sync has stored", async () => {
    const [atWrite, late] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    onTestFinished(() => late.resolve());
    let isFirst = true;
    const count = await work({ deadlineSeconds: 4, expireInSeconds: 6 }, ({ write }) => {
      if (!isFirst) return write;
      isFirst = false;
      return async (db, lock, work) => {
        atWrite.resolve();
        await late.promise;
        return write(db, lock, work);
      };
    });
    await send();
    await atWrite.promise;
    world.content({ releases: [{ tag: "v9", body: "Newer notes" }] });
    await send();
    // The queue closes the entry of the first one after 5 seconds, so the second one runs beside it.
    await expectStates(["failed", "completed"]);
    expect(count).toMatchObject({ started: 2, atOnce: 2 });
    const stored = await everything();

    late.resolve();
    await vi.waitUntil(() => count.running === 0, UNTIL);

    expect(await everything()).toEqual(stored);
    expect(stored.releases.map(({ notesSource }) => notesSource)).toEqual(["Newer notes"]);
    expect(stored.app).toMatchObject({ consecutiveFailures: 0, lastErrorCode: null });
    expect(stored.items).toMatchObject([{ run: "completed", status: "succeeded" }]);
  });
});
