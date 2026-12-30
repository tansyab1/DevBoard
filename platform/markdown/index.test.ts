import { getEventListeners } from "node:events";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createParseBudget, MAX_SOURCE_BYTES, RENDERER_VERSION, renderMarkdown } from "./index";
import type { MarkdownResult } from "./result";
import type * as Thread from "./thread";
import { LIMITS, renderInProcess } from "./thread";

vi.mock("./thread", async (importOriginal) => ({
  ...(await importOriginal<typeof Thread>()),
  renderInProcess: vi.fn(),
}));

const FILE = { owner: "octo", repo: "app", ref: "main", path: "README.md" };
const { signal: SIGNAL } = new AbortController();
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
    expect(await renderMarkdown("é".repeat(MAX_SOURCE_BYTES / 2), FILE, SIGNAL)).toEqual(SLOW);
    expect(renderInProcess).toHaveBeenCalledOnce();

    const over = `${"é".repeat(MAX_SOURCE_BYTES / 2)}a`;
    expect(await renderMarkdown(over, FILE, SIGNAL)).toEqual({ ok: false, code: "too_large" });
    expect(renderInProcess).toHaveBeenCalledOnce();
  });
});

test("the version of the output is the one with a box around each table", () => {
  expect(RENDERER_VERSION).toBe(3);
});

describe("one parse at a time", () => {
  test("a document waits for the one before it, and its time starts with its own process", async () => {
    const processes = heldProcesses();
    const all = Promise.all(["a", "b", "c"].map((source) => renderMarkdown(source, FILE, SIGNAL)));
    for (const count of [1, 2, 3]) {
      await settled();
      expect(processes).toHaveLength(count);
      processes[count - 1]?.resolve(SLOW);
    }
    expect(await all).toEqual([SLOW, SLOW, SLOW]);
    // Each process has all of the usual 5 seconds.
    const limits = { ...LIMITS, signal: SIGNAL };
    expect(vi.mocked(renderInProcess).mock.calls).toEqual([
      ["a", FILE, limits],
      ["b", FILE, limits],
      ["c", FILE, limits],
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
      ["a", "b", "c"].map((source) => renderMarkdown(source, FILE, SIGNAL)),
    );
    expect(results.map(({ status }) => status)).toEqual(["rejected", "rejected", "fulfilled"]);
  });
});

describe("the end of the job", () => {
  const reason = new Error("The job is over");

  test("ends the wait of a document at once, and it never gets a process", async () => {
    const processes = heldProcesses();
    const job = new AbortController();
    const first = renderMarkdown("a", FILE, SIGNAL);
    const waiting = renderMarkdown("b", FILE, job.signal);
    const behind = renderMarkdown("c", FILE, SIGNAL);
    await settled();

    job.abort(reason);
    // The first process still runs.
    await expect(waiting).rejects.toBe(reason);

    processes[0]?.resolve(SLOW);
    await settled();
    processes[1]?.resolve(SLOW);
    expect(await Promise.all([first, behind])).toEqual([SLOW, SLOW]);
    expect(vi.mocked(renderInProcess).mock.calls.map(([source]) => source)).toEqual(["a", "c"]);
  });

  test("before the call gives no process", async () => {
    await expect(renderMarkdown("a", FILE, AbortSignal.abort(reason))).rejects.toBe(reason);
    expect(renderInProcess).not.toHaveBeenCalled();
  });

  test("leaves no listener on the signal of a job that goes on", async () => {
    vi.mocked(renderInProcess).mockResolvedValue(SLOW);
    const { signal } = new AbortController();
    const added = vi.spyOn(signal, "addEventListener");
    const removed = vi.spyOn(signal, "removeEventListener");
    await renderMarkdown("a", FILE, signal);
    expect(added).toHaveBeenCalledOnce();
    expect(removed).toHaveBeenCalledOnce();
  });
});

describe("the budget of a sync", () => {
  let now = 0;
  const parseFor = (ms: number) => () => {
    now += ms;
    return Promise.resolve(SLOW);
  };
  const newBudget = () => createParseBudget({ now: () => now }, Infinity);

  test("is 60 seconds of its own parses. Then a document is not tried, and has no result", async () => {
    const budget = newBudget();
    vi.mocked(renderInProcess).mockImplementation(parseFor(59_999));
    expect(await renderMarkdown("a", FILE, SIGNAL, budget)).toEqual(SLOW);
    vi.mocked(renderInProcess).mockImplementation(parseFor(1));
    expect(await renderMarkdown("b", FILE, SIGNAL, budget)).toEqual(SLOW);
    expect(await renderMarkdown("c", FILE, SIGNAL, budget)).toBeNull();
    expect(renderInProcess).toHaveBeenCalledTimes(2);
    // Another sync has its own.
    expect(await renderMarkdown("d", FILE, SIGNAL, newBudget())).toEqual(SLOW);
  });

  test("the time in the queue is not counted", async () => {
    const budget = newBudget();
    const processes = heldProcesses();
    const other = renderMarkdown("a", FILE, SIGNAL);
    const waiting = renderMarkdown("b", FILE, SIGNAL, budget);
    await settled();
    now += 300_000;
    processes[0]?.resolve(SLOW);
    await settled();
    processes[1]?.resolve(SLOW);
    await Promise.all([other, waiting]);
    expect(budget.isSpent()).toBe(false);
  });

  test("ends at the latest at the given time, also while a document waits for its turn", async () => {
    const processes = heldProcesses();
    const budget = createParseBudget({ now: () => now }, now + 1_000);
    const other = renderMarkdown("a", FILE, SIGNAL);
    now += 999;
    const waiting = renderMarkdown("b", FILE, SIGNAL, budget);
    await settled();
    now += 1;
    processes[0]?.resolve(SLOW);
    expect(await other).toEqual(SLOW);
    expect(await waiting).toBeNull();
    expect(processes).toHaveLength(1);
  });

  test("a parse that ends with an error counts too", async () => {
    const budget = newBudget();
    vi.mocked(renderInProcess).mockImplementation(() => {
      now += 60_000;
      return Promise.reject(new Error("no process"));
    });
    await expect(renderMarkdown("a", FILE, SIGNAL, budget)).rejects.toThrow("no process");
    expect(budget.isSpent()).toBe(true);
  });
});

test("nothing stays on the signal of the job", async () => {
  vi.mocked(renderInProcess).mockResolvedValue(SLOW);
  const { signal } = new AbortController();
  await renderMarkdown("a", FILE, signal);
  expect(getEventListeners(signal, "abort")).toEqual([]);
});
