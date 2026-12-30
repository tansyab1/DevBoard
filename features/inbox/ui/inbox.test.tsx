import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { callApi } from "@/platform/http/client";
import { inboxItem } from "@/tests/fixtures/inbox-items";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { NO_FILTERS, writeFilters } from "./filters/filters";
import {
  answer,
  askedFor,
  CLI,
  inboxPage,
  itemsOf,
  minutesAgo,
  newClient,
  openAddress,
  pageOf,
  show,
  startOf,
} from "@/tests/fixtures/inbox-screen";
import { States } from "./slots/states";

vi.mock("@/platform/http/client", { spy: true });
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("./slots/states", () => ({ States: vi.fn(() => null) }));

beforeEach(() => {
  openAddress();
  answer(() => undefined);
});

const region = () => screen.getByRole("region", { name: "Items" });
const rows = () => within(region()).queryAllByRole("listitem");
const titles = () =>
  [...document.querySelectorAll("[data-slot=inbox-item-title] > span:first-child")].map(
    ({ textContent }) => textContent,
  );
const live = () => document.querySelector("[aria-live=polite]");
const failure = () => vi.mocked(States).mock.lastCall?.[0].failure;

describe("the list", () => {
  it("shows the items of the server in their order, with the count of all of them", async () => {
    await show(startOf(pageOf(itemsOf(2), { total: 14 })));

    expect(screen.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    expect(screen.getByText("14 items")).toBeVisible();
    expect(titles()).toEqual(["Title 1", "Title 2"]);
    expect(region()).toHaveAttribute("aria-busy", "false");
    expect(askedFor()).toEqual([]);
  });

  it("8 skeletons show while the items load, and the filters at once", () => {
    document.body.innerHTML = renderToString(inboxPage(new Promise(() => undefined)));

    expect(document.querySelectorAll("[data-slot=inbox-item-skeleton]")).toHaveLength(8);
    expect(document.querySelector("section")).toHaveAttribute("aria-busy", "true");
    expect(document.querySelector("h1")).toHaveTextContent("Inbox");
    expect(document.querySelector("[role=radio]")).not.toBeNull();
    document.body.innerHTML = "";
  });

  it("opening an item stores inbox_item_opened with app_id and kind", async () => {
    await show(startOf(pageOf([inboxItem({ kind: "pull_request", app: CLI, title: "Add it" })])));
    const link = screen.getByRole("link", { name: /Add it/ });
    link.addEventListener("click", (event) => event.preventDefault());
    await userEvent.click(link);

    expect(callApi).toHaveBeenCalledWith("post", "/api/v1/usage-events", {
      body: { event: "inbox_item_opened", fields: { appId: CLI.id, kind: "pull_request" } },
    });
  });

  it("asks the API if the server could not read the list", async () => {
    answer(() => pageOf(itemsOf(3)));
    await show(null);
    expect(await screen.findByText("3 items")).toBeVisible();
    expect(rows()).toHaveLength(3);
  });

  it("gives a failure to its slot, with a way to try again", async () => {
    await show(null);
    await waitFor(() => expect(failure()).toMatchObject({ hasItems: false }));
    expect(rows()).toHaveLength(0);
    expect(region()).toHaveAttribute("aria-busy", "false");
    expect(screen.queryByText("All caught up")).toBeNull();
    expect(screen.queryByText("0 items")).toBeNull();

    answer(() => pageOf(itemsOf(1)));
    act(() => failure()?.onRetry());
    expect(await screen.findByText("1 item")).toBeVisible();
    expect(failure()).toBeUndefined();
  });

  it("an item that comes twice shows once", async () => {
    answer(({ cursor }) => (cursor ? pageOf(itemsOf(2, 2), { total: 3 }) : undefined));
    await show(startOf(pageOf(itemsOf(2), { total: 3, nextCursor: "next" })));
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(titles()).toEqual(["Title 1", "Title 2", "Title 3"]));
  });

  it("has no axe finding", async () => {
    const { container } = await show();
    await expectNoAxeViolations(container);
  });
});

describe("further pages", () => {
  const first = () => startOf(pageOf(itemsOf(50), { total: 60, nextCursor: "next" }));

  it("load with the cursor, and the focus goes to the first new item", async () => {
    answer(({ cursor }) =>
      cursor === "next" ? pageOf(itemsOf(10, 51), { total: 60 }) : undefined,
    );
    await show(first());
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));

    await waitFor(() => expect(rows()).toHaveLength(60));
    expect(askedFor()).toEqual([{ first: false, dismissed: false, limit: 50, cursor: "next" }]);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(screen.getByRole("link", { name: /Title 51/ })).toHaveFocus();
  });

  it("does not take the focus from where the owner went meanwhile", async () => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    vi.mocked(callApi).mockReturnValue(promise);
    await show(first());
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    const busy = screen.getByRole("button", { name: "Load more" });
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(busy).toHaveFocus();
    const other = screen.getByRole("link", { name: /Title 3 / });
    act(() => other.focus());

    const { items, meta } = pageOf(itemsOf(10, 51), { total: 60 });
    await act(async () => {
      resolve({ data: items, meta });
      await promise;
    });
    await waitFor(() => expect(rows()).toHaveLength(60));
    expect(other).toHaveFocus();
  });

  it("a page that fails leaves the items and the button", async () => {
    await show(first());
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    const alert = await screen.findByRole("alert");
    // Only beside the button.
    expect(failure()).toBeUndefined();
    expect(rows()).toHaveLength(50);
    expect(screen.getByRole("button", { name: "Load more" })).toHaveFocus();

    answer(() => pageOf(itemsOf(10, 51), { total: 60 }));
    await userEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(rows()).toHaveLength(60));
  });
});

describe("nothing to show", () => {
  it("All caught up, with the age of the oldest data", async () => {
    await show(startOf(pageOf([])));
    expect(screen.getByRole("heading", { level: 3, name: "All caught up" })).toBeVisible();
    const text = "No community issues or pull requests are waiting on you. Last synced 3 min ago.";
    expect(screen.getByText(text)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(screen.queryByText("0 items")).toBeNull();
  });

  it.each([{ type: "issue" }, { first: true }, { app: CLI.id }] as const)(
    "each filter can leave nothing: %o",
    async (filter) => {
      const filters = { ...NO_FILTERS, ...filter };
      openAddress(writeFilters("", filters));
      await show(startOf(pageOf([]), filters));
      expect(screen.getByText("No items match these filters.")).toBeVisible();
      expect(screen.queryByText("All caught up")).toBeNull();
    },
  );

  it.each([
    ["never", { state: "never", syncedAt: null }, "Not synced yet"],
    ["syncing", { state: "syncing", syncedAt: null }, "Syncing…"],
    ["unknown", { state: "unavailable" }, "Sync status unavailable"],
    ["importing", { state: "syncing", progress: { done: 3, total: 9 } }, "Importing 3 of 9"],
  ] as const)(
    "does not claim that nothing waits while an app was never synced: %s",
    async (_, freshness, text) => {
      await show(startOf(pageOf([])), { freshness });
      expect(within(region()).getByText(text)).toBeVisible();
      expect(screen.queryByText("All caught up")).toBeNull();
      expect(screen.queryByText(/are waiting on you/)).toBeNull();
      expect(screen.queryByText("0 items")).toBeNull();
    },
  );

  it("an app that syncs again does not hide that all is done", async () => {
    await show(startOf(pageOf([])), {
      freshness: { state: "syncing", syncedAt: minutesAgo(9) },
    });
    expect(screen.getByText(/Last synced 9 min ago\./)).toBeVisible();
  });

  it("waits for the sync status before it says anything", async () => {
    await show(startOf(pageOf([])), { freshness: null });
    expect(region()).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("All caught up")).toBeNull();
  });

  it("no match: says so, and 'Clear filters' shows every item again", async () => {
    openAddress("?type=issue");
    answer(() => pageOf(itemsOf(2)));
    await show(startOf(pageOf([]), { ...NO_FILTERS, type: "issue" }));
    expect(screen.getByRole("heading", { name: "No items match these filters." })).toBeVisible();
    expect(screen.getByText("0 items")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(window.location.search).toBe("");
    expect(await screen.findByText("2 items")).toBeVisible();
    // The button that was pressed is gone.
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("while an app was never synced", () => {
  const never = { freshness: { state: "never", syncedAt: null } } as const;

  it("the switch for dismissed items is no filter: the page is the plain one", async () => {
    openAddress("?dismissed=true");
    answer(() => pageOf([]));
    const start = () => startOf(pageOf([]), { ...NO_FILTERS, dismissed: true });
    const { unmount } = await show(start(), never);
    expect(within(region()).getByText("Not synced yet")).toBeVisible();
    expect(screen.queryByText("0 items")).toBeNull();
    expect(screen.queryByText("No items match these filters.")).toBeNull();
    unmount();

    await show(start());
    expect(screen.getByText("All caught up")).toBeVisible();
    expect(screen.queryByText("0 items")).toBeNull();
  });

  it.each([{ type: "issue" }, { first: true }, { app: CLI.id }] as const)(
    "a filter does not claim that nothing matches: %o",
    async (filter) => {
      const filters = { ...NO_FILTERS, ...filter };
      openAddress(writeFilters("", filters));
      await show(startOf(pageOf([]), filters), never);
      expect(within(region()).getByText("Not synced yet")).toBeVisible();
      expect(screen.queryByText("0 items")).toBeNull();
      expect(screen.queryByText("No items match these filters.")).toBeNull();
    },
  );

  it("dismissed items show without a claim that nothing else waits", async () => {
    openAddress("?dismissed=true");
    answer(() => pageOf([]));
    const items = [inboxItem({ isDismissed: true })];
    await show(startOf(pageOf(items), { ...NO_FILTERS, dismissed: true }), never);
    // The page hears of the count a moment later.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(askedFor()).toHaveLength(1);
    expect(rows()).toHaveLength(1);
    expect(screen.queryByText("0 items")).toBeNull();
  });

  it("a filter waits for the sync status before it says anything", async () => {
    openAddress("?type=issue");
    const start = startOf(pageOf([]), { ...NO_FILTERS, type: "issue" });
    await show(start, { freshness: null });
    expect(region()).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No items match these filters.")).toBeNull();
  });
});

describe("the count", () => {
  it("is that of the newest page", async () => {
    await show(startOf(pageOf(itemsOf(2), { total: 4, nextCursor: "next" })));
    answer(() => pageOf(itemsOf(2, 3), { total: 5 }));
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("5 items")).toBeVisible();
  });

  it("'All caught up' is read when a filter that changes leaves nothing", async () => {
    openAddress("?type=issue");
    answer(() => pageOf([]));
    await show(startOf(pageOf(itemsOf(2)), { ...NO_FILTERS, type: "issue" }));
    await userEvent.click(screen.getByRole("radio", { name: "All" }));
    await waitFor(() => expect(live()).toHaveTextContent("All caught up"));
  });

  it("the count is read after a filter changes, and not before", async () => {
    answer(() => pageOf(itemsOf(3)));
    await show();
    // Longer than the pause before a count is read.
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(live()).toBeEmptyDOMElement();
    await userEvent.click(screen.getByRole("radio", { name: "PRs" }));
    await waitFor(() => expect(live()).toHaveTextContent("3 items"));
  });

  it("dismissed items show, but do not count", async () => {
    openAddress("?dismissed=true");
    answer(({ limit }) => (limit === 1 ? pageOf([], { total: 4 }) : undefined));
    const items = [...itemsOf(4), inboxItem({ id: "gone", isDismissed: true })];
    await show(startOf(pageOf(items), { ...NO_FILTERS, dismissed: true }));

    expect(await screen.findByText("4 items")).toBeVisible();
    expect(screen.queryByText("5 items")).toBeNull();
    expect(rows()).toHaveLength(5);
    expect(askedFor()).toEqual([{ first: false, dismissed: false, limit: 1 }]);
  });

  it("a later visit takes over what the server has read since", async () => {
    const client = newClient();
    const old = await show(startOf(pageOf(itemsOf(2))), { client });
    old.unmount();
    const later = { serverTime: "2026-12-24T05:01:00.000Z" };
    await show(startOf(pageOf(itemsOf(1), later)), { client });
    expect(screen.getByText("1 item")).toBeVisible();
    expect(rows()).toHaveLength(1);
  });
});
