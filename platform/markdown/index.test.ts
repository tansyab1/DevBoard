import { afterEach, describe, expect, test, vi } from "vitest";
import { MAX_SOURCE_BYTES, renderMarkdown } from "./index";
import type { MarkdownResult } from "./result";
import { renderInThread } from "./thread";

vi.mock("./thread", () => ({ renderInThread: vi.fn() }));

const FILE = { owner: "octo", repo: "app", ref: "main", path: "README.md" };
const SLOW = { ok: false, code: "too_slow" } as const;

/** Threads that end only when the test says so, in the order in which they started. */
function heldThreads() {
  const started: PromiseWithResolvers<MarkdownResult>[] = [];
  vi.mocked(renderInThread).mockImplementation(() => {
    const thread = Promise.withResolvers<MarkdownResult>();
    started.push(thread);
    return thread.promise;
  });
  return started;
}
/** Long enough for everything that waits for no thread. */
const settled = () => new Promise((done) => setImmediate(done));

afterEach(() => vi.mocked(renderInThread).mockReset());

describe("the size of the source", () => {
  test("1 MB of UTF-8 is allowed, and one byte more never reaches a thread", async () => {
    vi.mocked(renderInThread).mockResolvedValue(SLOW);
    expect(MAX_SOURCE_BYTES).toBe(1_048_576);
    expect(await renderMarkdown("é".repeat(MAX_SOURCE_BYTES / 2), FILE)).toEqual(SLOW);
    expect(renderInThread).toHaveBeenCalledOnce();

    const over = `${"é".repeat(MAX_SOURCE_BYTES / 2)}a`;
    expect(await renderMarkdown(over, FILE)).toEqual({ ok: false, code: "too_large" });
    expect(renderInThread).toHaveBeenCalledOnce();
  });
});

describe("one parse at a time", () => {
  test("a document waits for the one before it, and its time starts with its own thread", async () => {
    const threads = heldThreads();
    const all = Promise.all(["a", "b", "c"].map((source) => renderMarkdown(source, FILE)));
    for (const count of [1, 2, 3]) {
      await settled();
      expect(threads).toHaveLength(count);
      threads[count - 1]?.resolve(SLOW);
    }
    expect(await all).toEqual([SLOW, SLOW, SLOW]);
    // No limits are passed on, so each thread has all of the usual 5 seconds.
    expect(vi.mocked(renderInThread).mock.calls).toEqual([
      ["a", FILE],
      ["b", FILE],
      ["c", FILE],
    ]);
  });

  test("a thread that cannot start does not stop the next document", async () => {
    vi.mocked(renderInThread)
      .mockRejectedValueOnce(new Error("no thread"))
      .mockImplementationOnce(() => {
        throw new Error("no thread either");
      })
      .mockResolvedValueOnce(SLOW);
    const results = await Promise.allSettled(
      ["a", "b", "c"].map((source) => renderMarkdown(source, FILE)),
    );
    expect(results.map(({ status }) => status)).toEqual(["rejected", "rejected", "fulfilled"]);
  });
});
