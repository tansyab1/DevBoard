import { afterEach, describe, expect, test, vi } from "vitest";
import { MAX_SOURCE_BYTES, RENDERER_VERSION, renderMarkdown } from "./index";
import type { MarkdownResult } from "./result";
import { renderInProcess } from "./thread";

vi.mock("./thread", () => ({ renderInProcess: vi.fn() }));

const FILE = { owner: "octo", repo: "app", ref: "main", path: "README.md" };
const SLOW = { ok: false, code: "too_slow" } as const;

/** Processes that end only when the test says so, in the order in which they started. */
function heldProcesses() {
  const started: PromiseWithResolvers<MarkdownResult>[] = [];
  vi.mocked(renderInProcess).mockImplementation(() => {
    const process = Promise.withResolvers<MarkdownResult>();
    started.push(process);
    return process.promise;
  });
  return started;
}
/** Long enough for everything that waits for no process. */
const settled = () => new Promise((done) => setImmediate(done));

afterEach(() => vi.mocked(renderInProcess).mockReset());

describe("the size of the source", () => {
  test("1 MB of UTF-8 is allowed, and one byte more never reaches a process", async () => {
    vi.mocked(renderInProcess).mockResolvedValue(SLOW);
    expect(MAX_SOURCE_BYTES).toBe(1_048_576);
    expect(await renderMarkdown("é".repeat(MAX_SOURCE_BYTES / 2), FILE)).toEqual(SLOW);
    expect(renderInProcess).toHaveBeenCalledOnce();

    const over = `${"é".repeat(MAX_SOURCE_BYTES / 2)}a`;
    expect(await renderMarkdown(over, FILE)).toEqual({ ok: false, code: "too_large" });
    expect(renderInProcess).toHaveBeenCalledOnce();
  });
});

test("the version of the output is the one with a box around each table", () => {
  expect(RENDERER_VERSION).toBe(3);
});

describe("one parse at a time", () => {
  test("a document waits for the one before it, and its time starts with its own process", async () => {
    const processes = heldProcesses();
    const all = Promise.all(["a", "b", "c"].map((source) => renderMarkdown(source, FILE)));
    for (const count of [1, 2, 3]) {
      await settled();
      expect(processes).toHaveLength(count);
      processes[count - 1]?.resolve(SLOW);
    }
    expect(await all).toEqual([SLOW, SLOW, SLOW]);
    // No limits are passed on, so each process has all of the usual 5 seconds.
    expect(vi.mocked(renderInProcess).mock.calls).toEqual([
      ["a", FILE],
      ["b", FILE],
      ["c", FILE],
    ]);
  });

  test("a process that cannot start does not stop the next document", async () => {
    vi.mocked(renderInProcess)
      .mockRejectedValueOnce(new Error("no process"))
      .mockImplementationOnce(() => {
        throw new Error("no process either");
      })
      .mockResolvedValueOnce(SLOW);
    const results = await Promise.allSettled(
      ["a", "b", "c"].map((source) => renderMarkdown(source, FILE)),
    );
    expect(results.map(({ status }) => status)).toEqual(["rejected", "rejected", "fulfilled"]);
  });
});
