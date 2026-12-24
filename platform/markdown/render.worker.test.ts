import { beforeEach, expect, test, vi } from "vitest";

const threads = vi.hoisted(() => ({
  parentPort: null as { postMessage: (message: unknown) => void } | null,
  workerData: {
    markdown: "*hi*",
    file: { owner: "octo", repo: "app", ref: "main", path: "README.md" },
  },
}));
vi.mock("node:worker_threads", () => ({ ...threads, default: threads }));

beforeEach(() => vi.resetModules());

test("answers with the rendered document", async () => {
  const postMessage = vi.fn();
  threads.parentPort = { postMessage };
  vi.doMock("node:worker_threads", () => ({ ...threads, default: threads }));
  await import("./render.worker");
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({ ok: true, html: "<p><em>hi</em></p>" });
});

test("refuses to run outside a thread", async () => {
  threads.parentPort = null;
  vi.doMock("node:worker_threads", () => ({ ...threads, default: threads }));
  await expect(import("./render.worker")).rejects.toThrow("only runs as a thread");
});
