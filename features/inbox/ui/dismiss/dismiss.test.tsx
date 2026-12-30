import { type InfiniteData, onlineManager, type QueryClient } from "@tanstack/react-query";
import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxItemData } from "@/components/devboard/inbox-item";
import { toast, Toaster } from "@/components/ui/sonner";
import { ApiError, callApi, NoAnswerError } from "@/platform/http/client";
import {
  askedFor,
  BOARD,
  CLI,
  inboxPage,
  itemsOf,
  newClient,
  openAddress,
  pageOf,
  type Query,
  startOf,
} from "@/tests/fixtures/inbox-screen";
import { inboxItem } from "@/tests/fixtures/inbox-items";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme } from "@/tests/helpers/theme";
import { parseFilters } from "../filters/filters";
import type { InboxPage } from "../list/inbox-query";
import { waitingCount } from "../list/waiting-count";

/* R-029: dismiss, "Undo", "Show dismissed" and "Restore" in the page, with an API that keeps what it is told. */

vi.mock("@/platform/http/client", { spy: true });
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const DISMISSED = "Dismissed until there's new activity.";
const FADE = 150;
type Method = "put" | "delete";

/** What the server has. */
let items: InboxItemData[];
/** How it answers a change: it can wait or fail. */
let respond: (method: Method, id: string) => Promise<void> | void;
let sent: string[];
let isReduced: boolean;

/** An answer that does not come during the test. Then it does, or its request would go on in the next one. */
let unanswered: (() => void)[] = [];
const never = () => new Promise<void>((resolve) => void unanswered.push(resolve));

beforeEach(() => {
  openAddress();
  isReduced = false;
  items = itemsOf(4);
  sent = [];
  respond = () => undefined;
  vi.useFakeTimers();
  vi.mocked(callApi).mockImplementation((async (
    method: Method,
    path: string,
    input: { query?: Query; path?: { itemId: string } } = {},
  ) => {
    if (path === "/api/v1/inbox-items") return list(input.query ?? {});
    if (path !== "/api/v1/inbox-items/{itemId}/dismissal") throw new NoAnswerError(path);
    const id = input.path?.itemId ?? "";
    sent.push(`${method} ${id}`);
    await respond(method, id);
    store(id, method === "put");
    return undefined;
  }) as never);
});
afterEach(async () => {
  unanswered.forEach((resolve) => resolve());
  unanswered = [];
  await act(() => vi.advanceTimersByTimeAsync(10));
  onlineManager.setOnline(true);
  act(() => void toast.dismiss());
  vi.useRealTimers();
});

const store = (id: string, isDismissed: boolean) =>
  void (items = items.map((item) => (item.id === id ? { ...item, isDismissed } : item)));

function list({ app, type, first, dismissed, limit = 50 }: Query) {
  const found = items.filter(
    (item) =>
      (app ?? item.app.id) === item.app.id &&
      (type ?? item.kind) === item.kind &&
      (!first || item.isFirstTimeContributor) &&
      (dismissed || !item.isDismissed),
  );
  const { items: data, meta } = pageOf(found.slice(0, limit), { total: found.length });
  return { data, meta };
}

/** A few steps of the page, or this time in ms. */
const pass = (duration = 10) => act(() => vi.advanceTimersByTimeAsync(duration));

/** A message fades out before it is gone. */
async function settle() {
  for (let step = 0; step < 4; step += 1) await pass(100);
}

async function open(search = "", client = newClient()) {
  openAddress(search);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: isReduced && query.includes("reduce"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const filters = parseFilters(search);
  const { data, meta } = list(filters);
  const start = Promise.resolve(startOf({ items: data, meta }, filters));
  const page = await act(async () => {
    const shown = renderInTheme(
      "light",
      <>
        {inboxPage(start, { client })}
        <Toaster label="Notifications" closeLabel="Close" />
      </>,
    );
    await start;
    return shown;
  });
  await pass();
  return { ...page, client };
}

const shown = () =>
  [...document.querySelectorAll<HTMLElement>("[data-item]")].map(({ dataset }) =>
    Number(dataset.item?.replace("item-", "")),
  );
const rowOf = (number: number) => {
  const row = document.querySelector<HTMLElement>(`[data-item="item-${number}"]`);
  if (!row) throw new Error(`${number} is not there`);
  return row;
};
const button = (name: string | RegExp, within_: HTMLElement = document.body) =>
  within(within_).getByRole("button", { name });
function press(element: HTMLElement) {
  act(() => {
    element.focus();
    element.click();
  });
}
const dismiss = (number: number) => press(button(/^Dismiss /, rowOf(number)));
const restore = (number: number) => press(button(/^Restore /, rowOf(number)));
const title = (number: number) => within(rowOf(number)).getAllByRole("link")[0];
const says = (text: string) => expect(screen.getByText(text)).toBeVisible();
const count = (text: string) =>
  expect(within(screen.getByRole("main")).getByText(text)).toBeVisible();

describe("dismissing", () => {
  it("the row fades out and leaves, the counts fall, and the focus goes to the next item", async () => {
    const { client } = await open();
    dismiss(2);
    await pass();
    expect(rowOf(2)).toHaveClass("opacity-0");
    expect(rowOf(1)).not.toHaveClass("opacity-0");
    says(DISMISSED);
    await pass(FADE);
    expect(shown()).toEqual([1, 3, 4]);
    count("3 items");
    expect(client.getQueryData(waitingCount().queryKey)).toBe(3);
    expect(title(3)).toHaveFocus();
    expect(sent).toEqual(["put item-2"]);
  });

  it("with less motion it leaves at once", async () => {
    isReduced = true;
    await open();
    dismiss(2);
    await pass();
    expect(shown()).toEqual([1, 3, 4]);
  });

  it("the focus goes to the one before if it was the last, and to the heading if it was the only one", async () => {
    items = itemsOf(2);
    await open();
    dismiss(2);
    await pass(FADE + 1);
    expect(title(1)).toHaveFocus();
    dismiss(1);
    await pass(FADE + 1);
    says("All caught up");
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("the page does not wait for the server", async () => {
    respond = never;
    await open();
    dismiss(1);
    dismiss(3);
    await pass(FADE + 1);
    expect(shown()).toEqual([2, 4]);
    count("2 items");
  });

  it("a second press while the row fades sends nothing", async () => {
    await open();
    dismiss(2);
    await pass(FADE / 2);
    dismiss(2);
    await pass(FADE);
    expect(sent).toEqual(["put item-2"]);
  });

  it("an older answer of the list does not bring the item back", async () => {
    const { client } = await open();
    const { promise, resolve } = Promise.withResolvers<unknown>();
    const old = list({});
    vi.mocked(callApi).mockReturnValueOnce(promise);
    void client.refetchQueries({ queryKey: ["inbox-items", "list"] });
    respond = never;
    dismiss(2);
    await pass(FADE + 1);
    resolve(old);
    await pass();
    expect(shown()).toEqual([1, 3, 4]);
  });

  it("new activity brings it back, and it can be dismissed again", async () => {
    await open();
    dismiss(2);
    await pass(FADE + 1);
    store("item-2", false);
    await pass(60_001);
    expect(shown()).toEqual([1, 2, 3, 4]);
    count("4 items");
    dismiss(2);
    await pass(FADE + 1);
    expect(shown()).toEqual([1, 3, 4]);
    count("3 items");
    expect(sent).toEqual(["put item-2", "put item-2"]);
  });

  it("only lists with the item change, and each count falls by one", async () => {
    items = [
      inboxItem({ number: 1, app: CLI, kind: "pull_request" }),
      inboxItem({ number: 2, app: BOARD, isFirstTimeContributor: true }),
      inboxItem({ number: 3, app: CLI }),
    ];
    const client = newClient();
    const search = `?app=${CLI.id}`;
    const first = await open(search, client);
    const counts = [
      { type: "issue" },
      { type: "pull_request" },
      { app: BOARD.id },
      { first: true },
    ];
    for (const filters of counts) {
      await act(() => client.fetchQuery(waitingCount({ first: false, ...filters } as never)));
    }
    respond = never;
    dismiss(1);
    await pass(FADE + 1);
    const values = counts.map((filters) =>
      client.getQueryData(waitingCount({ first: false, ...filters } as never).queryKey),
    );
    expect(values).toEqual([2, 0, 1, 1]);
    expect(client.getQueryData(waitingCount().queryKey)).toBe(2);
    count("1 item");
    first.unmount();
  });
});

describe("while the server has not answered", () => {
  const totalOf = (client: QueryClient, search: string) =>
    client.getQueryData<InfiniteData<InboxPage>>(["inbox-items", "list", search])?.pages.at(-1)
      ?.meta.total;

  it("a list of other items keeps its number", async () => {
    items = [inboxItem({ number: 1, kind: "pull_request" }), inboxItem({ number: 2 })];
    const { client } = await open("?type=issue");
    act(() => screen.getByRole("radio", { name: "All" }).click());
    await pass();
    respond = never;
    dismiss(1);
    await pass(FADE + 10);
    expect(totalOf(client, "")).toBe(1);
    expect(totalOf(client, "?type=issue")).toBe(1);
  });

  it("Undo puts the item in its place, and a count of 0 rises", async () => {
    items = items.map((item, index) => ({
      ...item,
      waitingSince: `2026-12-2${index}T00:00:00.000Z`,
      kind: index === 1 ? "pull_request" : "issue",
    }));
    const { client } = await open();
    const prs = waitingCount({ first: false, type: "pull_request" });
    await act(() => client.fetchQuery(prs));
    respond = never;
    dismiss(2);
    await pass(FADE + 10);
    expect(client.getQueryData(prs.queryKey)).toBe(0);
    press(button("Undo"));
    await pass();
    expect(shown()).toEqual([1, 2, 3, 4]);
    expect(client.getQueryData(prs.queryKey)).toBe(1);
  });

  it('with "Show dismissed" the item stays', async () => {
    await open("?dismissed=true");
    respond = never;
    dismiss(2);
    await pass();
    expect(shown()).toEqual([1, 2, 3, 4]);
    expect(within(rowOf(2)).getByText("Dismissed")).toBeVisible();
    count("3 items");
  });

  it("an item that new activity has brought back leaves again", async () => {
    await open();
    dismiss(2);
    await pass(FADE + 10);
    store("item-2", false);
    await pass(60_010);
    respond = never;
    dismiss(2);
    await pass(FADE + 10);
    expect(shown()).toEqual([1, 3, 4]);
  });

  it("the list is read again after the last of two answers, and not between them", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    respond = (_, id) => (id === "item-2" ? promise : undefined);
    await open();
    dismiss(1);
    dismiss(2);
    await pass(FADE + 10);
    expect(sent).toHaveLength(2);
    expect(askedFor()).toEqual([]);
    resolve();
    await pass();
    expect(askedFor()).toHaveLength(1);
  });
});

describe("Undo", () => {
  it("brings the item back to its place for 10 seconds", async () => {
    await open();
    dismiss(2);
    await pass(9000);
    press(button("Undo"));
    await pass();
    expect(shown()).toEqual([1, 2, 3, 4]);
    count("4 items");
    says("Restored to your inbox.");
    await settle();
    expect(screen.queryByText(DISMISSED)).toBeNull();
    expect(sent).toEqual(["put item-2", "delete item-2"]);
  });

  it("is gone after 10 seconds", async () => {
    await open();
    dismiss(2);
    await pass(9000);
    expect(button("Undo")).toBeVisible();
    await pass(1100);
    await settle();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("while the row fades, the row stays, and the requests go one after the other", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    respond = (method) => (method === "put" ? promise : undefined);
    await open();
    dismiss(2);
    await pass(FADE / 3);
    press(button("Undo"));
    await pass(FADE + 1);
    expect(shown()).toEqual([1, 2, 3, 4]);
    count("4 items");
    expect(sent).toEqual(["put item-2"]);
    resolve();
    await pass();
    expect(sent).toEqual(["put item-2", "delete item-2"]);
    expect(shown()).toEqual([1, 2, 3, 4]);
    expect(items[1]?.isDismissed).toBe(false);
  });

  it("sends what still waits when the page goes away", async () => {
    respond = never;
    await open();
    dismiss(2);
    await pass();
    press(button("Undo"));
    await pass();
    expect(sent).toEqual(["put item-2"]);
    window.dispatchEvent(new Event("pagehide"));
    expect(sent).toEqual(["put item-2", "delete item-2"]);
    expect(vi.mocked(callApi).mock.lastCall?.[2]).toMatchObject({ keepalive: true });
  });

  it("each item has its own message", async () => {
    await open();
    dismiss(1);
    dismiss(2);
    await pass(FADE + 1);
    expect(screen.getAllByText(DISMISSED)).toHaveLength(2);
  });

  it("brings the last one back where nothing is left", async () => {
    items = itemsOf(1);
    const { client } = await open();
    dismiss(1);
    await pass(FADE + 1);
    says("All caught up");
    respond = never;
    press(button("Undo"));
    await pass();
    expect(shown()).toEqual([1]);
    expect(client.getQueryData(waitingCount().queryKey)).toBe(1);
  });
});

describe("a failure", () => {
  const fail = () => {
    throw new NoAnswerError("down");
  };

  it("the item returns, and a message that stays offers Retry", async () => {
    respond = fail;
    await open();
    dismiss(2);
    await pass(FADE + 1);
    expect(shown()).toEqual([1, 2, 3, 4]);
    count("4 items");
    await settle();
    expect(screen.queryByText(DISMISSED)).toBeNull();
    await pass(120_000);
    says("Couldn't dismiss the item.");

    respond = () => undefined;
    press(button("Retry"));
    await pass(FADE + 1);
    expect(shown()).toEqual([1, 3, 4]);
    says(DISMISSED);
    await settle();
    expect(screen.queryByText("Couldn't dismiss the item.")).toBeNull();
  });

  it("of Undo: the item leaves again, and Retry restores it", async () => {
    await open();
    dismiss(2);
    await pass(FADE + 1);
    respond = fail;
    press(button("Undo"));
    await pass();
    expect(shown()).toEqual([1, 3, 4]);
    says("Couldn't restore the item.");
    respond = () => undefined;
    press(button("Retry"));
    await pass();
    expect(shown()).toEqual([1, 2, 3, 4]);
  });

  it("the item returns also if the list cannot be read", async () => {
    await open();
    vi.mocked(callApi).mockRejectedValue(new NoAnswerError("down"));
    dismiss(2);
    await pass(FADE + 10);
    expect(shown()).toEqual([1, 2, 3, 4]);
    count("4 items");
  });

  it("without a session there is no message, because the page is being left", async () => {
    respond = () => {
      throw new ApiError("unauthenticated", 401, "", [], undefined);
    };
    await open();
    dismiss(2);
    await pass(FADE + 10);
    expect(screen.queryByText("Couldn't dismiss the item.")).toBeNull();
    expect(shown()).toEqual([1, 3, 4]);
  });

  it("without a connection it is told at once", async () => {
    onlineManager.setOnline(false);
    respond = fail;
    await open();
    dismiss(2);
    await pass(FADE + 1);
    says("Couldn't dismiss the item.");
  });

  it("an item that is gone needs no message", async () => {
    await open();
    respond = () => {
      items = items.filter(({ id }) => id !== "item-2");
      throw new ApiError("not_found", 404, "", [], undefined);
    };
    dismiss(2);
    await pass(FADE + 1);
    expect(shown()).toEqual([1, 3, 4]);
    await settle();
    expect(screen.queryByText(DISMISSED)).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

describe("Show dismissed", () => {
  it("shows the item with its badge and Restore, and it does not count", async () => {
    await open();
    dismiss(2);
    await pass(FADE + 1);
    act(() => screen.getByRole("switch", { name: "Show dismissed" }).click());
    await pass();
    expect(window.location.search).toBe("?dismissed=true");
    expect(shown()).toEqual([1, 2, 3, 4]);
    expect(within(rowOf(2)).getByText("Dismissed")).toBeVisible();
    count("3 items");
    await expectNoAxeInRealTime();

    restore(2);
    await pass();
    says("Restored to your inbox.");
    expect(within(rowOf(2)).queryByText("Dismissed")).toBeNull();
    count("4 items");
    expect(button(/^Dismiss /, rowOf(2))).toHaveFocus();
  });

  it("an item that is dismissed there stays, without a fade", async () => {
    await open("?dismissed=true");
    dismiss(2);
    await pass();
    expect(rowOf(2)).not.toHaveClass("opacity-0");
    expect(within(rowOf(2)).getByText("Dismissed")).toBeVisible();
    expect(shown()).toEqual([1, 2, 3, 4]);
    count("3 items");
    expect(button(/^Restore /, rowOf(2))).toHaveFocus();
  });
});

async function expectNoAxeInRealTime() {
  vi.useRealTimers();
  await expectNoAxeViolations(screen.getByRole("main"));
  vi.useFakeTimers();
}
