import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type * as Threads from "node:worker_threads";
import { describe, expect, test, vi } from "vitest";
import { LIMITS, renderInThread, threadFile } from "./thread";

const started = vi.hoisted((): Threads.WorkerOptions[] => []);
vi.mock("node:worker_threads", async (importOriginal) => {
  const original = await importOriginal<typeof Threads>();
  class Worker extends original.Worker {
    constructor(file: string | URL, options: Threads.WorkerOptions = {}) {
      super(file, options);
      started.push(options);
    }
  }
  return { ...original, Worker };
});

const FILE = { owner: "octo", repo: "app", ref: "main", path: "README.md" };

/** A thread that runs `code` in place of the parser. */
const running = (code: string) => ({
  url: new URL(`data:text/javascript,${encodeURIComponent(code)}`),
  execArgv: [],
});
const PORT = 'import { parentPort, workerData } from "node:worker_threads";';
const ANSWER = "const answer = (html) => parentPort.postMessage({ ok: true, html });";
/** Ends a program that hangs. A busy machine needs some of it for the start alone. */
const PROGRAM_MS = 60_000;

describe("the parse thread", () => {
  test("renders", async () => {
    expect(await renderInThread("*hi*", FILE)).toEqual({ ok: true, html: "<p><em>hi</em></p>" });
  });

  test("has the approved limits", () => {
    expect(LIMITS).toEqual({ timeMs: 5_000, memoryMb: 512 });
  });

  test("gets the source and the file, and no environment variable", async () => {
    vi.stubEnv("DEVBOARD_TEST_MARKER", "marker");
    const thread = running(
      `${PORT} ${ANSWER} answer(JSON.stringify({ env: Object.keys(process.env), workerData }));`,
    );
    expect(await renderInThread("text", FILE, LIMITS, thread)).toEqual({
      ok: true,
      html: JSON.stringify({ env: [], workerData: { markdown: "text", file: FILE } }),
    });
  });

  // Not read from inside the thread: 4096 MB is also the default on a computer with much memory.
  test("has a limit of Node's own far above the watched one", async () => {
    await renderInThread("", FILE, LIMITS, running(""));
    expect(started.at(-1)?.resourceLimits).toEqual({ maxOldGenerationSizeMb: 4_096 });
  });

  test.each([
    ["null", "null"],
    ["a text", '"<p>a</p>"'],
    ["no fields", "{}"],
    ["HTML that is no text", "{ ok: true, html: { toString: 1 } }"],
    ["no HTML", '{ ok: true, code: "failed" }'],
    ["an unknown code", '{ ok: false, code: "marker" }'],
    ["no code", '{ ok: false, html: "<p>a</p>" }'],
    ["another kind of failure", '{ ok: 0, code: "too_large" }'],
    ["another kind of success", '{ ok: 1, html: "<p>a</p>" }'],
  ])("an answer of another shape is no result: %s", async (_name, message) => {
    const thread = running(`${PORT} parentPort.postMessage(${message});`);
    expect(await renderInThread("", FILE, LIMITS, thread)).toEqual({ ok: false, code: "failed" });
  });

  test("only the known fields of an answer are passed on", async () => {
    for (const result of [
      { ok: true, html: "<p>a</p>" },
      { ok: false, code: "too_large" },
    ]) {
      const message = JSON.stringify({ ...result, more: "marker" });
      const thread = running(`${PORT} parentPort.postMessage(${message});`);
      expect(await renderInThread("", FILE, LIMITS, thread)).toEqual(result);
    }
  });

  test("is stopped at the time limit, also in a loop that never yields", async () => {
    const channel = new BroadcastChannel("devboard-thread-test");
    const counted = new Promise<Int32Array>((done) => {
      channel.onmessage = (event) => done((event as unknown as { data: Int32Array }).data);
    });
    const thread = running(
      `const count = new Int32Array(new SharedArrayBuffer(4));
       new BroadcastChannel("devboard-thread-test").postMessage(count);
       setTimeout(() => { for (;;) Atomics.add(count, 0, 1); }, 50);`,
    );
    const start = performance.now();
    const result = renderInThread("", FILE, { ...LIMITS, timeMs: 1_000 }, thread);
    const count = await counted;
    expect(await result).toEqual({ ok: false, code: "too_slow" });
    // The usual limit would stop it too, only later.
    expect(performance.now() - start).toBeLessThan(LIMITS.timeMs);
    channel.close();

    // Two equal counts in a row: nothing runs any more.
    await vi.waitFor(() => {
      const before = Atomics.load(count, 0);
      expect(before).toBeGreaterThan(0);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      expect(Atomics.load(count, 0)).toBe(before);
    }, 3_000);
  });

  // With Node's own limit as the cap, the first of these ended this whole process.
  test.each([
    ["one large array", "const all = []; for (;;) all.push(1.5);"],
    ["many objects", "const all = []; for (;;) all.push({ a: { b: [1] } });"],
    ["many texts", "const all = []; for (let i = 0; ; i++) all.push('x'.repeat(1000) + i);"],
  ])("is stopped at the memory limit, and this process lives on: %s", async (_name, code) => {
    const limits = { ...LIMITS, memoryMb: 32 };
    expect(await renderInThread("", FILE, limits, running(code))).toEqual({
      ok: false,
      code: "failed",
    });
  });

  test("is watched all the time, not only at the end of a long parse", async () => {
    const thread = running(
      `${PORT} ${ANSWER} globalThis.all = new Array(1e7).fill(0.5);
       setTimeout(() => answer(""), 500);`,
    );
    expect(await renderInThread("", FILE, { ...LIMITS, memoryMb: 32 }, thread)).toEqual({
      ok: false,
      code: "failed",
    });
  });

  test.each([
    ["throws", 'throw new Error("marker-content");'],
    ["ends without an answer", ""],
    ["ends itself", "process.exit(1);"],
    ["does not exist", undefined],
  ])("a thread that %s gives only a code", async (_name, code) => {
    const thread =
      code === undefined
        ? { url: new URL("./missing.js", import.meta.url), execArgv: [] }
        : running(code);
    expect(await renderInThread("", FILE, LIMITS, thread)).toEqual({ ok: false, code: "failed" });
  });

  // In a program of its own, because only its end shows all that it wrote and that nothing is left.
  test(
    "prints nothing of its own, and leaves nothing that keeps the process running",
    async () => {
      const { url } = running(
        `${PORT} ${ANSWER} console.log("marker-out"); console.error("marker-err");
         setTimeout(() => answer("done"), 200);`,
      );
      const program = `
        import { renderInThread } from ${JSON.stringify(new URL("./thread.ts", import.meta.url).href)};
        const thread = { url: new URL(${JSON.stringify(url.href)}), execArgv: [] };
        const limits = { timeMs: ${10 * PROGRAM_MS}, memoryMb: 512 };
        const result = await renderInThread("", {}, limits, thread);
        await new Promise((done) => setTimeout(done, 200));
        process.stdout.write(JSON.stringify(result));`;
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        ["--import", "tsx", "--input-type=module", "--eval", program],
        { timeout: PROGRAM_MS },
      );
      expect(JSON.parse(stdout)).toEqual({ ok: true, html: "done" });
      expect(stderr).toBe("");
    },
    2 * PROGRAM_MS,
  );
});

describe("the address of the thread file", () => {
  test("is beside the bundle in the build", () => {
    expect(threadFile("file:///app/dist/worker/main.js")).toEqual({
      url: new URL("file:///app/dist/worker/render.worker.js"),
      execArgv: [],
    });
  });

  test("is the source in development, which tsx loads", () => {
    const { url, execArgv } = threadFile(new URL("./thread.ts", import.meta.url).href);
    expect(fileURLToPath(url)).toMatch(/platform\/markdown\/render\.worker\.ts$/);
    expect(execArgv).toEqual(["--import", "tsx"]);
  });
});
