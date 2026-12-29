import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { appOf, appsOf, NOW } from "./overview-table/apps.fixture";
import { changed, newestChanges, VISIBILITY, type VisibilityChange } from "./visibility-changes";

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
