import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { LIMITS, renderInThread, threadFile } from "./thread";

const FILE = { owner: "octo", repo: "app", ref: "main", path: "README.md" };

/** A thread that runs `code` in place of the parser. */
const running = (code: string) => ({
  url: new URL(`data:text/javascript,${encodeURIComponent(code)}`),
  execArgv: [],
});
const PORT = 'import { parentPort, workerData } from "node:worker_threads";';

describe("the parse thread", () => {
  test("renders", async () => {
    expect(await renderInThread("*hi*", FILE)).toEqual({ ok: true, html: "<p><em>hi</em></p>" });
  });

  test("has the approved limits", () => {
    expect(LIMITS.timeMs).toBe(5_000);
    expect(LIMITS.memoryMb).toBeGreaterThan(0);
  });

  test("gets the source and the file, and no environment variable", async () => {
    vi.stubEnv("DEVBOARD_TEST_MARKER", "marker");
    const thread = running(
      `${PORT} parentPort.postMessage({ env: Object.keys(process.env), workerData });`,
    );
    expect(await renderInThread("text", FILE, LIMITS, thread)).toEqual({
      env: [],
      workerData: { markdown: "text", file: FILE },
    });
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

  test("prints nothing of its own", async () => {
    const written = [
      vi.spyOn(process.stdout, "write").mockReturnValue(true),
      vi.spyOn(process.stderr, "write").mockReturnValue(true),
    ];
    const thread = running(
      `${PORT} console.log("marker-content"); console.error("marker-content");
       setTimeout(() => parentPort.postMessage({ ok: true, html: "" }), 50);`,
    );
    await renderInThread("", FILE, LIMITS, thread);
    const output = JSON.stringify(written.flatMap((spy) => spy.mock.calls));
    expect(output).not.toContain("marker-content");
  });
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
