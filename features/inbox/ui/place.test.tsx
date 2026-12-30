import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { callApi } from "@/platform/http/client";
import type { InboxPage } from "./list/inbox-query";
import type { RowWindowProps } from "./list/use-rows";
import {
  answer,
  itemsOf,
  newClient,
  openAddress,
  pageOf,
  show,
  startOf,
} from "@/tests/fixtures/inbox-screen";

vi.mock("@/platform/http/client", { spy: true });
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

/** jsdom has no layout: the list begins at 300 px, and each row is 80 px high. */
const [LIST_TOP, ROW] = [300, 80];

const marginOf = (row: Element) => parseFloat((row as HTMLElement).style.marginTop) || 0;
function topOf(row: Element): number {
  const before = row.previousElementSibling;
  return (before ? topOf(before) + ROW : LIST_TOP) + marginOf(row);
}

beforeEach(() => {
  openAddress();
  window.history.scrollRestoration = "auto";
  vi.stubGlobal("scrollY", 0);
  const scrollTo = (top: number) => {
    vi.stubGlobal("scrollY", Math.max(0, top));
    window.dispatchEvent(new Event("scroll"));
  };
  vi.stubGlobal(
    "scrollBy",
    vi.fn(({ top = 0 }: ScrollToOptions) => scrollTo(window.scrollY + top)),
  );
  vi.stubGlobal(
    "scrollTo",
    vi.fn(({ top = 0 }: ScrollToOptions) => scrollTo(top)),
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const isRow = this.matches("[data-item]");
    const top = (isRow ? topOf(this) : LIST_TOP) - window.scrollY;
    return { top, bottom: top + ROW, height: ROW } as DOMRect;
  });
});

const scrollPage = (top: number) =>
  act(() => {
    vi.stubGlobal("scrollY", top);
    window.dispatchEvent(new Event("scroll"));
  });
const row = (id: string) => {
  const found = document.querySelector(`[data-item="${id}"]`);
  if (!found) throw new Error(`${id} is not in the page`);
  return found;
};
const placeOf = (id: string) => row(id).getBoundingClientRect().top;
const title = (number: number) =>
  screen.getByRole("link", { name: new RegExp(`Title ${number} `) });
const saved = () => (window.history.state as { inboxPlace?: unknown } | null)?.inboxPlace;

describe("the place in the list", () => {
  const LEFT = { inboxPlace: { item: "item-70", index: 69, top: 120 } };
  const first = () => startOf(pageOf(itemsOf(50), { total: 90, nextCursor: "next" }));

  it("is kept in the entry of the history, beside what is there already", async () => {
    window.history.replaceState({ __NA: true, tree: "x" }, "");
    await show(startOf(pageOf(itemsOf(30))));
    // Row 10 is the first of which something shows.
    scrollPage(LIST_TOP + 9 * ROW + 30);

    await waitFor(() => expect(saved()).toEqual({ item: "item-10", index: 9, top: -30 }));
    expect(window.history.state).toMatchObject({ __NA: true, tree: "x" });
    scrollPage(200);
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(saved()).toEqual({ page: 200 });
  });

  it("comes back after a reload, however slow the further pages are", async () => {
    const { promise, resolve } = Promise.withResolvers<InboxPage>();
    window.history.replaceState(LEFT, "");
    answer(() => undefined);
    const { callApi } = await import("@/platform/http/client");
    vi.mocked(callApi).mockReturnValue(promise.then(({ items, meta }) => ({ data: items, meta })));
    await show(first());
    expect(window.scrollY).toBe(0);
    expect(window.history.scrollRestoration).toBe("manual");
    // A second reload meanwhile must not lose it.
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(saved()).toEqual(LEFT.inboxPlace);

    await act(async () => {
      resolve(pageOf(itemsOf(40, 51), { total: 90 }));
      await promise;
    });
    await waitFor(() => expect(placeOf("item-70")).toBe(120));
    expect(document.body).toHaveFocus();
  });

  it("does not move the page if the owner has begun to scroll", async () => {
    window.history.replaceState(LEFT, "");
    const { promise, resolve } = Promise.withResolvers<unknown>();
    const { callApi } = await import("@/platform/http/client");
    vi.mocked(callApi).mockReturnValue(promise);
    await show(first());
    act(() => void window.dispatchEvent(new Event("wheel")));
    await act(async () => {
      resolve({ data: itemsOf(40, 51), meta: pageOf([], { total: 90 }).meta });
      await promise;
    });
    await waitFor(() => expect(document.querySelectorAll("[data-item]")).toHaveLength(90));
    expect(window.scrollY).toBe(0);
  });

  it("goes to the same number of the list if the item is gone, and gives up without a page", async () => {
    window.history.replaceState({ inboxPlace: { item: "gone", index: 20, top: 100 } }, "");
    answer(() => pageOf(itemsOf(40, 51), { total: 90 }));
    const { unmount } = await show(first());
    expect(placeOf("item-21")).toBe(100);
    unmount();

    vi.stubGlobal("scrollY", 0);
    window.history.replaceState(LEFT, "");
    answer(() => undefined);
    await show(first());
    await waitFor(() => expect(placeOf("item-50")).toBe(120));
  });

  it.each([
    { inboxPlace: "x" },
    { inboxPlace: { item: 1, index: "a" } },
    { inboxPlace: null },
    { inboxPlace: { item: "item-2", index: Infinity, top: 0 } },
  ])("ignores what is no place: %j", async (state) => {
    window.history.replaceState(state, "");
    await show();
    expect(window.scrollY).toBe(0);
    expect(document.querySelectorAll("[data-item]")).toHaveLength(2);
  });

  it("leaves scrolling to the browser again when the page goes", async () => {
    const { unmount } = await show();
    unmount();
    expect(window.history.scrollRestoration).toBe("auto");
  });
});

describe("an item leaves", () => {
  async function leave(ids: readonly number[], before: () => void) {
    const client = newClient();
    await show(startOf(pageOf(itemsOf(20))), { client });
    act(before);
    const rest = itemsOf(20).filter(({ number }) => !ids.includes(number));
    answer(() => pageOf(rest));
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(document.querySelectorAll("[data-item]")).toHaveLength(rest.length));
  }

  it("the focus goes from its title to the next one", async () => {
    await leave([4, 5], () => title(4).focus());
    expect(title(6)).toHaveFocus();
  });

  it("the focus goes to the one before if it was the last", async () => {
    await leave([20], () => title(20).focus());
    expect(title(19)).toHaveFocus();
  });

  it("the focus goes to the heading if it was the only one", async () => {
    const all = Array.from({ length: 20 }, (_, index) => index + 1);
    await leave(all, () => title(3).focus());
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("the focus stays where else it is", async () => {
    await leave([4], () => {
      title(4).focus();
      screen.getByRole("radio", { name: "All" }).focus();
    });
    expect(screen.getByRole("radio", { name: "All" })).toHaveFocus();
  });

  it("what the owner reads does not move when items above it leave", async () => {
    await leave([2, 11], () => {
      vi.stubGlobal("scrollY", LIST_TOP + 10 * ROW + 30);
      window.dispatchEvent(new Event("scroll"));
    });
    // Item 11 was the first in view, and has left too.
    expect(placeOf("item-12")).toBe(50);
  });
});

it("the page is the reader's again after rows have left", async () => {
  const client = newClient();
  // With another count, the list would show a second time at once.
  const meta = { total: 62, nextCursor: "next" };
  await show(startOf(pageOf(itemsOf(20), meta)), { client });
  scrollPage(LIST_TOP + 9 * ROW);
  answer(() => pageOf(itemsOf(20, 3), meta));
  await act(() => client.invalidateQueries());
  await waitFor(() => expect(document.querySelector("[data-item=item-22]")).not.toBeNull());
  expect(window.scrollY).toBe(LIST_TOP + 7 * ROW);
  await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

  scrollPage(LIST_TOP + 3 * ROW);
  // The list shows again, with the same rows.
  vi.mocked(callApi).mockReturnValue(new Promise(() => undefined));
  await userEvent.click(screen.getByRole("button", { name: "Load more" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Load more" })).toHaveAttribute("aria-busy", "true"),
  );
  expect(window.scrollY).toBe(LIST_TOP + 3 * ROW);
});

describe("a long list", () => {
  /** Holds the first and the last two rows, and what must stay. */
  const report = vi.fn<(props: RowWindowProps) => void>();
  function FakeWindow(props: RowWindowProps) {
    const { ids, focusedId, onChange } = props;
    useLayoutEffect(() => {
      report(props);
      const kept = [0, 1, ids.indexOf(focusedId ?? ""), ids.length - 2, ids.length - 1];
      const places = [...new Set(kept)].filter((index) => index >= 0).sort((a, b) => a - b);
      const rows = places.map((index, position) => ({
        index,
        id: String(ids[index]),
        before: (index - (places[position - 1] ?? -1) - 1) * ROW,
      }));
      onChange({ rows, after: 0, measure: () => undefined });
      // eslint-disable-next-line react-hooks/exhaustive-deps -- `onChange` would call it for ever
    }, [ids, focusedId]);
    return null;
  }
  const loadRowWindow = () => Promise.resolve({ RowWindow: FakeWindow });
  const rows = () => document.querySelectorAll("[data-item]");

  it("virtualised above 100, and whole up to 100", async () => {
    answer(({ cursor }) =>
      cursor === "a"
        ? pageOf(itemsOf(50, 51), { total: 120, nextCursor: "b" })
        : pageOf(itemsOf(20, 101), { total: 120 }),
    );
    await show(startOf(pageOf(itemsOf(50), { total: 120, nextCursor: "a" })), { loadRowWindow });
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(rows()).toHaveLength(100));
    expect(report).not.toHaveBeenCalled();
    expect(row("item-3")).not.toHaveAttribute("aria-setsize");

    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    // The one with the focus stays too.
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(title(101)).toHaveFocus();
    expect(row("item-101")).toHaveAttribute("aria-posinset", "101");
    expect(row("item-101")).toHaveAttribute("aria-setsize", "120");
    expect(placeOf("item-119") + window.scrollY).toBe(LIST_TOP + 118 * ROW);
    const props = report.mock.lastCall?.[0];
    expect(props?.ids).toHaveLength(120);
    expect(props?.start.heights.size).toBe(120);
    expect(props?.start.top).toBe(LIST_TOP);
    expect(props?.gap).toBe(0);
  });

  /** Holds the rows of the window, as the real part does. */
  function ScrolledWindow({ ids, onChange }: RowWindowProps) {
    useLayoutEffect(() => {
      const hold = () => {
        const first = Math.max(0, Math.floor((window.scrollY - LIST_TOP) / ROW) - 3);
        const rows = ids.slice(first, first + 12).map((id, position) => ({
          ...{ index: first + position, id },
          before: position === 0 ? first * ROW : 0,
        }));
        onChange({ rows, after: 0, measure: () => undefined });
      };
      hold();
      window.addEventListener("scroll", hold);
      return () => window.removeEventListener("scroll", hold);
    }, [ids, onChange]);
    return null;
  }

  it.each([
    ["leave", 100, itemsOf(200).filter(({ number }) => number > 60)],
    [
      "leave with the first one in sight",
      101,
      itemsOf(200).filter(({ number }) => number > 60 && number !== 100),
    ],
    ["come", 100, [...itemsOf(60, 901), ...itemsOf(200)]],
  ])(
    "what is read stays in place when more rows than the window holds %s above it",
    async (_, read, next) => {
      const client = newClient();
      // As in a browser, whose event comes after the next paint.
      vi.stubGlobal("scrollBy", ({ top = 0 }: ScrollToOptions) =>
        vi.stubGlobal("scrollY", window.scrollY + top),
      );
      await show(startOf(pageOf(itemsOf(200))), {
        client,
        loadRowWindow: () => Promise.resolve({ RowWindow: ScrolledWindow }),
      });
      scrollPage(LIST_TOP + 99 * ROW + 10);
      await waitFor(() => expect(rows()).toHaveLength(12));
      const before = placeOf(`item-${read}`);

      answer(() => pageOf(next));
      await act(() => client.invalidateQueries());
      expect(await screen.findByText(`${next.length} items`)).toBeVisible();
      expect(placeOf(`item-${read}`)).toBe(before);
    },
  );

  it("shows every row if the part does not load", async () => {
    await show(startOf(pageOf(itemsOf(120))), {
      loadRowWindow: () => Promise.reject(new Error("offline")),
    });
    expect(rows()).toHaveLength(120);
  });
});
