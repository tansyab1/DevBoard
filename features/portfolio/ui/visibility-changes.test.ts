// @vitest-environment jsdom
// React Query keeps everything for ever where there is no window.
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { appOf, appsOf, NOW } from "./overview-table/apps.fixture";
import type { AppList } from "./overview-table/app-list";
import {
  changed,
  newestChanges,
  VISIBILITY,
  type VisibilityChange,
  withRunningChanges,
} from "./visibility-changes";

const listOf = (numbers: number[]) => ({
  apps: numbers.map((number) => appOf(number)),
  refresh: null,
  serverTime: NOW,
});
const change = (visibility: "visible" | "hidden", before: string[] = []): VisibilityChange => ({
  app: appOf(1),
  visibility,
  before,
});
const ids = ({ apps }: { apps: readonly { id: string }[] }) => apps.map(({ id }) => id);

describe("changed", () => {
  it.each([
    ["after the last app that was before it", [0, 2, 3], ["id-0"], [0, 1, 2, 3]],
    ["at the start without one", [2, 3], ["id-0"], [1, 2, 3]],
    ["at the end", [0, 2], ["id-0", "id-2"], [0, 2, 1]],
    ["in an empty list", [], ["id-0"], [1]],
  ])("puts an app back %s", (_place, list, before, result) => {
    expect(ids(changed(listOf(list), change("visible", before)))).toEqual(
      result.map((number) => `id-${number}`),
    );
  });

  it("does not add an app twice, and leaves the place that the server gave", () => {
    const list = listOf([0, 2, 1]);
    expect(changed(list, change("visible", ["id-0"]))).toBe(list);
  });

  it("hides without a change of the list that it got", () => {
    const list = { ...listOf([]), apps: appsOf(3) };
    expect(ids(changed(list, change("hidden")))).toEqual(["id-0", "id-2"]);
    expect(list.apps).toHaveLength(3);
  });
});

it("a request that has not started yet is no change", () => {
  const client = new QueryClient();
  client.getMutationCache().build(client, { mutationKey: VISIBILITY });
  expect(newestChanges(client).size).toBe(0);
});

describe("a list that was read before a change had ended", () => {
  const MINUTE = 60_000;
  const at = (seconds: number) => new Date(Date.parse(NOW) + seconds * 1_000).toISOString();
  const read = (seconds: number, numbers = [0, 1, 2]): AppList => ({
    ...listOf(numbers),
    serverTime: at(seconds),
  });

  /** A request that the server answers at that second, or refuses without one. */
  async function send(client: QueryClient, visibility: "visible" | "hidden", seconds?: number) {
    const mutation = client.getMutationCache().build(client, {
      mutationKey: VISIBILITY,
      mutationFn: () =>
        seconds === undefined
          ? Promise.reject(new Error("refused"))
          : Promise.resolve({ data: {}, meta: { serverTime: at(seconds) } }),
    });
    await mutation.execute(change(visibility, ["id-0"]) as never).catch(() => undefined);
  }

  it.each([
    ["older than the hide", 4, ["id-0", "id-2"]],
    ["of the same time", 5, ["id-0", "id-2"]],
    ["newer, for example after a change in another tab", 6, ["id-0", "id-1", "id-2"]],
  ])("does not show the hidden app if it is %s", async (_name, seconds, result) => {
    const client = new QueryClient();
    await send(client, "hidden", 5);

    expect(ids(withRunningChanges(client, read(seconds)))).toEqual(result);
  });

  it("a newer list without the app wins over an Undo that ended before it", async () => {
    const client = new QueryClient();
    await send(client, "visible", 5);

    expect(ids(withRunningChanges(client, read(4, [0, 2])))).toEqual(["id-0", "id-1", "id-2"]);
    expect(ids(withRunningChanges(client, read(6, [0, 2])))).toEqual(["id-0", "id-2"]);
  });

  it.each([
    ["before both", 1, [0, 1, 2]],
    ["between the two", 5, [0, 2]],
  ])("an Undo after the hide decides for a list %s", async (_name, seconds, numbers) => {
    const client = new QueryClient();
    await send(client, "hidden", 4);
    await send(client, "visible", 6);

    const list = withRunningChanges(client, read(seconds, numbers));
    expect(ids(list)).toEqual(["id-0", "id-1", "id-2"]);
  });

  it("an Undo that was refused does not make the hide forgotten", async () => {
    const client = new QueryClient();
    await send(client, "hidden", 5);
    await send(client, "visible");

    expect(ids(withRunningChanges(client, read(4)))).toEqual(["id-0", "id-2"]);
  });

  it("a newer list stays the same object, and the finished changes are dropped after a while", async () => {
    vi.useFakeTimers();
    try {
      const client = new QueryClient();
      for (let second = 1; second <= 20; second += 1) await send(client, "hidden", second);

      const newer = read(21);
      expect(withRunningChanges(client, newer)).toBe(newer);
      await vi.advanceTimersByTimeAsync(5 * MINUTE);
      expect(client.getMutationCache().getAll()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
