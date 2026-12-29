import { beforeEach, describe, expect, test, vi } from "vitest";
import type { components } from "@/platform/http/api-types.gen";
import { callApi, NoAnswerError } from "@/platform/http/client";
import { loadAppList, refreshOf } from "./app-list";
import { appOf, NOW } from "./apps.fixture";

vi.mock("@/platform/http/client", { spy: true });

type SyncRun = components["schemas"]["SyncRun"];
type Item = SyncRun["items"][number];

const item = (appId: string | null, status: Item["status"]): Item => ({
  ...{ appId, status, name: "x", errorCode: null, deferredReason: null },
  ...{ expectedAt: null, durationMs: null },
});
const run = (status: SyncRun["status"], ...items: Item[]): SyncRun => ({
  ...{ id: "run-1", kind: "refresh_all", status, total: items.length, succeeded: 0, failed: 0 },
  ...{ startedAt: NOW, finishedAt: null, items },
});

const page = (numbers: number[], total: number, nextCursor: string | null = null) => ({
  data: numbers.map((number) => appOf(number)),
  meta: { serverTime: NOW, requestId: "r", total, nextCursor },
});

/** The answers, in order. An error is thrown. */
function answerWith(...answers: unknown[]) {
  const call = vi.mocked(callApi).mockReset();
  for (const answer of answers) {
    if (answer instanceof Error) call.mockRejectedValueOnce(answer);
    else call.mockResolvedValueOnce(answer);
  }
}
const names = async (loaded: ReturnType<typeof loadAppList>) =>
  (await loaded).apps.map(({ name }) => name);

beforeEach(() => answerWith());

describe("refreshOf", () => {
  test("names the apps that an active run syncs now", () => {
    const items = [
      item("a", "running"),
      item("b", "waiting"),
      item(null, "running"),
      item("c", "failed"),
    ];

    expect(refreshOf(run("running", ...items))).toEqual({ runId: "run-1", appIds: ["a"] });
    expect(refreshOf(run("queued", ...items))).toEqual({ runId: "run-1", appIds: ["a"] });
  });

  test("a run that has ended is no refresh", () => {
    expect(refreshOf(run("completed", item("a", "running")))).toBeNull();
    expect(refreshOf(run("stopped"))).toBeNull();
  });
});

describe("loadAppList", () => {
  test("reads every page", async () => {
    answerWith(page([1, 2], 3, "next"), page([3], 3));
    const { signal } = new AbortController();

    const list = await loadAppList(undefined, signal);

    expect(list.apps.map(({ name }) => name)).toEqual(["app-1", "app-2", "app-3"]);
    expect(list).toMatchObject({ refresh: null, serverTime: NOW });
    expect(vi.mocked(callApi).mock.calls).toEqual([
      ["get", "/api/v1/apps", { query: { cursor: undefined }, signal }],
      ["get", "/api/v1/apps", { query: { cursor: "next" }, signal }],
    ]);
  });

  test("an app that comes in two pages shows once, at its later place", async () => {
    answerWith(page([1, 2], 3, "next"), page([3, 1], 3));

    await expect(names(loadAppList())).resolves.toEqual(["app-2", "app-3", "app-1"]);
    expect(callApi).toHaveBeenCalledTimes(2);
  });

  test("fewer apps than total load the list again, once", async () => {
    answerWith(page([1, 2], 3, "next"), page([2], 3), page([1, 3], 3, "next"), page([2], 3));

    await expect(names(loadAppList())).resolves.toEqual(["app-1", "app-3", "app-2"]);

    answerWith(page([1], 3), page([1, 2], 3), page([1, 2, 3], 3));

    await expect(names(loadAppList())).resolves.toEqual(["app-1", "app-2"]);
    expect(callApi).toHaveBeenCalledTimes(2);
  });

  test("asks for the run that was active", async () => {
    vi.mocked(callApi).mockImplementation(((_method: string, path: string) =>
      Promise.resolve(
        path === "/api/v1/apps" ? page([1], 1) : { data: run("running", item("id-1", "running")) },
      )) as never);

    await expect(loadAppList("run-1")).resolves.toMatchObject({
      refresh: { runId: "run-1", appIds: ["id-1"] },
    });
    expect(callApi).toHaveBeenCalledWith("get", "/api/v1/sync-runs/{runId}", {
      path: { runId: "run-1" },
      signal: undefined,
    });
  });

  test("the list shows although the run cannot be read", async () => {
    vi.mocked(callApi).mockImplementation(((_method: string, path: string) =>
      path === "/api/v1/apps"
        ? Promise.resolve(page([1], 1))
        : Promise.reject(new NoAnswerError("lost"))) as never);

    await expect(loadAppList("run-1")).resolves.toMatchObject({ refresh: null });
  });

  test("a failure of the list is one", async () => {
    answerWith(new NoAnswerError("lost"));

    await expect(loadAppList()).rejects.toThrow("lost");
  });
});
