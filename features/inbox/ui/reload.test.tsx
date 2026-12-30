import { focusManager, onlineManager } from "@tanstack/react-query";
import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callApi } from "@/platform/http/client";
import {
  answer,
  askedFor,
  BOARD,
  CLI,
  itemsOf,
  openAddress,
  pageOf,
  show,
  startOf,
} from "@/tests/fixtures/inbox-screen";
import { NO_FILTERS, parseFilters } from "./filters/filters";

/* A page that stays open. The syncs change the list behind it. */

vi.mock("@/platform/http/client", { spy: true });
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const MINUTE = 60_000;
const LIST = { ...NO_FILTERS, limit: 50 };
const COUNT_ONLY = { ...NO_FILTERS, limit: 1 };
const FAILED = "Couldn't load the inbox.";

const scrollBy = vi.fn();

beforeEach(() => {
  openAddress();
  vi.useFakeTimers();
  vi.stubGlobal("scrollBy", scrollBy.mockClear());
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

const pass = (duration: number) => act(() => vi.advanceTimersByTimeAsync(duration));
async function nextMinute() {
  await pass(MINUTE);
  // The page hears of an answer a moment later.
  await pass(1);
}
const title = (number: number) =>
  screen.getByRole("link", { name: new RegExp(`Title ${number} `) });
const shown = () =>
  [...document.querySelectorAll<HTMLElement>("[data-item]")].map(({ dataset }) => dataset.item);
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => act(() => (button(name).focus(), button(name).click()));
const live = () => document.querySelector("p[aria-live=polite]");

describe("each minute", () => {
  it("the list loads again: a new item comes, one leaves, and the count follows", async () => {
    await show(startOf(pageOf(itemsOf(3))));
    answer(() => pageOf(itemsOf(4).slice(1), { total: 7 }));
    await pass(MINUTE - 1);
    expect(askedFor()).toEqual([]);

    await pass(2);
    expect(shown()).toEqual(["item-2", "item-3", "item-4"]);
    expect(screen.getByText("7 items")).toBeVisible();
    await nextMinute();
    expect(askedFor()).toEqual([LIST, LIST]);
    // Nobody has asked for this number.
    expect(live()).toBeEmptyDOMElement();
  });

  it("items come where nothing waited", async () => {
    await show(startOf(pageOf([])));
    expect(screen.getByText("All caught up")).toBeVisible();
    answer(() => pageOf(itemsOf(3)));
    await nextMinute();
    expect(screen.queryByText("All caught up")).toBeNull();
    expect(shown()).toHaveLength(3);
  });

  it("without a change, the rows, the focus and the place stay", async () => {
    await show(startOf(pageOf(itemsOf(3))));
    const row = title(2);
    act(() => row.focus());
    answer(() => pageOf(itemsOf(3), { serverTime: "2026-12-24T05:01:00.000Z" }));
    await nextMinute();
    expect(askedFor()).toHaveLength(1);
    expect(title(2)).toBe(row);
    expect(row).toHaveFocus();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("an open filter stays open, with what is typed", async () => {
    await show();
    answer(() => pageOf(itemsOf(4)));
    press("App All apps");
    const field = screen.getByRole("combobox", { name: "Find an app" });
    act(() => field.focus());
    await nextMinute();
    expect(screen.getByRole("combobox", { name: "Find an app" })).toBe(field);
    expect(field).toHaveFocus();
    expect(document.querySelectorAll("[data-item]")).toHaveLength(4);
  });

  it("every page that was loaded comes again, in the new order of the pages", async () => {
    await show(startOf(pageOf(itemsOf(2), { total: 4, nextCursor: "old" })));
    answer(() => pageOf(itemsOf(2, 3), { total: 4 }));
    press("Load more");
    await pass(1);
    expect(shown()).toHaveLength(4);

    vi.mocked(callApi).mockClear();
    answer(({ cursor }) =>
      cursor ? pageOf(itemsOf(1, 4), { total: 3 }) : pageOf(itemsOf(2, 2), { nextCursor: "new" }),
    );
    await nextMinute();
    expect(askedFor()).toEqual([LIST, { ...LIST, cursor: "new" }]);
    expect(shown()).toEqual(["item-2", "item-3", "item-4"]);
  });

  it.each([
    ["?type=issue", "the badge"],
    ["?dismissed=true", "the heading and the badge"],
  ])("with %s, the count for %s comes again too", async (search) => {
    openAddress(search);
    let total = 4;
    answer(({ limit }) => (limit === 1 ? pageOf([], { total }) : pageOf(itemsOf(5))));
    await show(startOf(pageOf(itemsOf(5)), parseFilters(search)));
    await pass(1);
    vi.mocked(callApi).mockClear();
    total = 3;
    await nextMinute();
    expect(askedFor()).toContainEqual(COUNT_ONLY);
    if (search.includes("dismissed")) expect(screen.getByText("3 items")).toBeVisible();
  });

  it("also where the browser says that it is offline, as in a network without the internet", async () => {
    onlineManager.setOnline(false);
    await show(startOf(pageOf(itemsOf(1))));
    answer(() => pageOf(itemsOf(2)));
    await nextMinute();
    expect(shown()).toHaveLength(2);
  });
});

it("a hidden tab asks for nothing, and loads at once when it shows again", async () => {
  await show();
  answer(() => pageOf(itemsOf(4)));
  act(() => focusManager.setFocused(false));
  await pass(5 * MINUTE);
  expect(askedFor()).toEqual([]);

  act(() => focusManager.setFocused(true));
  await pass(1);
  expect(shown()).toHaveLength(4);
});

it("the list of the server is as old as the page when the owner takes a filter away", async () => {
  openAddress("?type=issue");
  const initial = startOf(pageOf(itemsOf(2)), { ...NO_FILTERS, type: "issue" });
  answer(() => pageOf(itemsOf(3)));
  await show(initial);
  const choose = (name: string) => act(() => screen.getByRole("radio", { name }).click());
  choose("PRs");
  // The browser forgets a list that nobody shows after 5 minutes.
  await pass(6 * MINUTE);
  choose("Issues");
  await pass(1);
  expect(shown()).toHaveLength(3);
});

describe("while it fails", () => {
  it("the old items stay below the message, until a later minute brings the new ones", async () => {
    await show(startOf(pageOf(itemsOf(2))));
    answer(() => undefined);
    await nextMinute();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(FAILED);
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeVisible();
    expect(shown()).toHaveLength(2);
    await nextMinute();
    // The same element: a screen reader reads it once.
    expect(screen.getByRole("alert")).toBe(alert);

    answer(() => pageOf(itemsOf(3)));
    await nextMinute();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(shown()).toHaveLength(3);
  });

  it("nothing claims that all is done", async () => {
    await show(startOf(pageOf([])));
    answer(() => undefined);
    await nextMinute();
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByText("All caught up")).toBeNull();
  });

  it("Retry without a list: the message and its button stay until there is an answer", async () => {
    answer(() => undefined);
    await show(null);
    await pass(1);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED);

    const { promise, resolve } = Promise.withResolvers<unknown>();
    vi.mocked(callApi).mockReturnValue(promise);
    press("Retry");
    await pass(1);
    expect(button("Retry")).toHaveFocus();
    expect(button("Retry")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("region", { name: "Items" })).toHaveAttribute("aria-busy", "true");

    const { items: data, meta } = pageOf(itemsOf(2));
    resolve({ data, meta });
    await pass(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(shown()).toHaveLength(2);
    // The button that was pressed is gone.
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("does not take the focus from another place when the message goes", async () => {
    await show(startOf(pageOf(itemsOf(2))));
    answer(() => undefined);
    await nextMinute();
    act(() => title(2).focus());
    answer(() => pageOf(itemsOf(2)));
    await nextMinute();
    expect(title(2)).toHaveFocus();
  });

  it("does not take the focus, and the page to the top, if it was nowhere", async () => {
    await show(startOf(pageOf(itemsOf(2))));
    answer(() => undefined);
    await nextMinute();
    answer(() => pageOf(itemsOf(2)));
    await nextMinute();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.body).toHaveFocus();
  });
});

describe('the focus of "Load more"', () => {
  const start = () => startOf(pageOf(itemsOf(3), { total: 4, nextCursor: "next" }));

  it("goes to the last item if the page brings nothing new and is the last", async () => {
    await show(start());
    answer(() => pageOf(itemsOf(1, 3), { total: 3 }));
    press("Load more");
    await pass(1);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(title(3)).toHaveFocus();
  });

  it("goes to the last item if a sync takes the further page away", async () => {
    await show(start());
    act(() => button("Load more").focus());
    answer(() => pageOf(itemsOf(3)));
    await nextMinute();
    expect(title(3)).toHaveFocus();
  });

  it("goes to the heading if nothing is left", async () => {
    await show(start());
    act(() => button("Load more").focus());
    answer(() => pageOf([]));
    await nextMinute();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("stays after a failure, also when a later minute brings new items", async () => {
    await show(start());
    answer(() => undefined);
    press("Load more");
    await pass(1);
    expect(screen.getByRole("alert")).toBeVisible();
    answer(() => pageOf(itemsOf(4), { total: 5, nextCursor: "next" }));
    await nextMinute();
    expect(shown()).toHaveLength(4);
    expect(button("Load more")).toHaveFocus();
  });
});

describe("the apps of the filter after the server could not read the page", () => {
  const app = ({ id, owner, name }: typeof CLI) => ({ id, owner, name });
  const giveApps = (isReady: () => boolean) =>
    vi.mocked(callApi).mockImplementation(((
      _: string,
      path: string,
      { query }: { query?: { cursor?: string } } = {},
    ) => {
      const { items, meta } = pageOf(itemsOf(1));
      if (path !== "/api/v1/apps") return Promise.resolve({ data: items, meta });
      if (!isReady()) return Promise.reject(new Error("down"));
      return Promise.resolve(
        query?.cursor
          ? { data: [app(BOARD)], meta: { ...meta, nextCursor: null } }
          : { data: [app(CLI)], meta: { ...meta, nextCursor: "more" } },
      );
    }) as never);
  const options = () => screen.getAllByRole("option").map(({ textContent }) => textContent);

  it("come from the API, all of them by name, and again if that fails first", async () => {
    let isReady = false;
    giveApps(() => isReady);
    await show(null);
    await pass(1);
    isReady = true;
    await nextMinute();
    press("App All apps");
    expect(options()).toEqual([
      expect.stringContaining("All apps"),
      expect.stringContaining("board"),
      expect.stringContaining("cli-tool"),
    ]);
    vi.mocked(callApi).mockClear();
    await pass(3 * MINUTE);
    expect(vi.mocked(callApi).mock.calls.filter(([, path]) => path === "/api/v1/apps")).toEqual([]);
  });
});
