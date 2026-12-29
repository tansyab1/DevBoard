import { Readable } from "node:stream";
import type * as Threads from "node:worker_threads";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const started = vi.hoisted(() => ({ threads: [] as { code: string; unref: () => void }[] }));
vi.mock("node:worker_threads", async (importOriginal) => ({
  ...(await importOriginal<typeof Threads>()),
  Worker: class {
    unref = vi.fn();
    constructor(code: string) {
      started.threads.push({ code, unref: this.unref });
    }
  },
}));

const FILE = { owner: "octo", repo: "app", ref: "main", path: "README.md" };
const written = vi.fn<(text: string) => boolean>(() => true);

beforeEach(() => {
  vi.resetModules();
  started.threads = [];
  vi.spyOn(process.stdout, "write").mockImplementation(written as typeof process.stdout.write);
});
afterEach(() => written.mockClear());

const execArgv = [...process.execArgv];
afterEach(() => void (process.execArgv = [...execArgv]));

const input = (text: string) =>
  vi.spyOn(process, "stdin", "get").mockReturnValue(Readable.from([text]) as typeof process.stdin);

test("reads a document from its input and writes one answer", async () => {
  input(JSON.stringify({ markdown: "*hi*", file: FILE }));
  await import("./render.worker");
  expect(written).toHaveBeenCalledExactlyOnceWith('{"ok":true,"html":"<p><em>hi</em></p>"}');
});

test("the thread that watches the parent starts before the parse and does not keep the process", async () => {
  input("no JSON");
  await expect(import("./render.worker")).rejects.toThrow(SyntaxError);
  expect(started.threads).toHaveLength(1);
  expect(started.threads[0]?.code).toContain("SIGKILL");
  expect(started.threads[0]?.unref).toHaveBeenCalledOnce();
  expect(written).not.toHaveBeenCalled();
});

test("with the permission model it starts no thread, which would escape the model", async () => {
  process.execArgv = [...execArgv, "--permission"];
  input(JSON.stringify({ markdown: "*hi*", file: FILE }));
  await import("./render.worker");
  expect(started.threads).toEqual([]);
  expect(written).toHaveBeenCalledOnce();
});
