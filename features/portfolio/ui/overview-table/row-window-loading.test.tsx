import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { renderInTheme } from "@/tests/helpers/theme";
import { appOf, appsOf, NOW } from "./apps.fixture";
import { OverviewTable } from "./overview-table";
import { loadRowWindow } from "./load-row-window";

vi.mock("./load-row-window");

const FLAGGED = { attention: { ...appOf(1).attention, needsAttention: true } };
const rows = () => [...document.querySelectorAll<HTMLElement>("tr[data-index]")];
const { overview, attention, appActions, status, common, sync, time } = CATALOGUE;

const queries = new QueryClient();
let part: PromiseWithResolvers<Awaited<ReturnType<typeof loadRowWindow>>>;

beforeEach(() => {
  part = Promise.withResolvers();
  vi.mocked(loadRowWindow).mockReturnValue(part.promise);
});

const listOf = (count = 150) => [...appsOf(count - 1), appOf(count, FLAGGED)];
const tableOf = (apps: ReturnType<typeof listOf>) => (
  <QueryClientProvider client={queries}>
    <IntlProvider messages={{ overview, attention, appActions, status, common, sync, time }}>
      <ServerClockProvider serverTime={NOW}>
        <main>
          <OverviewTable
            view={{
              apps,
              sort: "attention",
              areDescriptionsFull: false,
              layout: "table",
            }}
            facts={{
              appCount: apps.length,
              highestScore: 12,
              refreshingApps: new Set(),
              onOtherScore: () => undefined,
            }}
          />
        </main>
      </ServerClockProvider>
    </IntlProvider>
  </QueryClientProvider>
);
const show = (count?: number) => renderInTheme("light", tableOf(listOf(count)));
/** The part arrives. */
const arrive = () =>
  act(async () => {
    part.resolve(await import("./row-window"));
    await part.promise;
  });

function expectAllRows() {
  expect(rows()).toHaveLength(150);
  expect(screen.getByRole("table")).toHaveAttribute("aria-rowcount", "151");
  expect(document.querySelectorAll("tr[aria-hidden]")).toHaveLength(0);
}

it("until its part is there, a long list has its first and last rows and the height of all", async () => {
  show();

  expect(rows().map((row) => Number(row.dataset.index))).toEqual([
    ...Array.from({ length: 30 }, (_, index) => index),
    ...[144, 145, 146, 147, 148, 149],
  ]);
  expect(document.querySelector("tr[aria-hidden] td")).toHaveStyle({ height: `${114 * 53}px` });
  await act(() => Promise.resolve());
});

it.each([
  ["", false],
  [", also when React did not hear of the focus", true],
])(
  "no row is replaced when the part comes, and the focused one stays%s",
  async (_also, isUnheard) => {
    show();
    const link = screen.getAllByRole("link", { name: /^app-25/ })[0] ?? document.body;
    const stop = (event: Event) => isUnheard && event.stopPropagation();
    document.addEventListener("focusin", stop, true);
    act(() => link.focus());
    document.removeEventListener("focusin", stop, true);
    const [first] = rows();

    await arrive();

    expect(document.querySelector("tbody")).toHaveAttribute("data-rows", "window");
    expect(rows()[0]).toBe(first);
    expect(link).toHaveFocus();
  },
);

it("the focused row stays while the part loads, wherever it moves", async () => {
  const { rerender } = show();
  const link = screen.getAllByRole("link", { name: /^app-25/ })[0] ?? document.body;
  act(() => link.focus());
  const apps = listOf();
  const [moved = appOf(1)] = apps.splice(25, 1);

  rerender(tableOf([...apps.slice(0, 80), moved, ...apps.slice(80)]));

  expect(link).toHaveFocus();
  expect(link.closest("tr")).toHaveAttribute("aria-rowindex", "82");
  await act(() => Promise.resolve());
});

it("the window starts with the real heights of the rows that were there", async () => {
  vi.spyOn(HTMLTableRowElement.prototype, "getBoundingClientRect").mockReturnValue({
    height: 90,
  } as DOMRect);
  show();

  await arrive();

  const last = Math.max(
    ...rows()
      .map((row) => Number(row.dataset.index))
      .filter((i) => i < 144),
  );
  expect(last).toBeLessThan(28);
  expect(document.querySelector("tr[aria-hidden] td")).toHaveStyle({
    height: `${(29 - last) * 90 + 114 * 53}px`,
  });
});

it("shows every row at once if the part fails", async () => {
  vi.useFakeTimers();
  try {
    show();
    part.reject(new Error("The file is gone, as after an update of the server."));
    await act(async () => {
      await part.promise.catch(() => undefined);
    });
    expectAllRows();
  } finally {
    vi.useRealTimers();
  }
});

it("shows every row if the part takes too long, and stays with that", async () => {
  vi.useFakeTimers();
  try {
    show();
    act(() => void vi.advanceTimersByTime(2_900));
    expect(rows()).toHaveLength(36);
    act(() => void vi.advanceTimersByTime(200));
    expectAllRows();

    const RowWindow = vi.fn(() => null);
    await act(async () => {
      part.resolve({ RowWindow } as never);
      await part.promise;
    });
    expectAllRows();
    expect(RowWindow).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("a page that is left waits for nothing", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    show();
    const waiting = vi.getTimerCount();
    cleanup();
    expect(vi.getTimerCount()).toBeLessThan(waiting);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("a part that answers after the page is left changes nothing", async () => {
  const error = vi.spyOn(console, "error");
  show();
  cleanup();

  part.reject(new Error("too late"));
  await act(() => Promise.resolve());

  expect(error).not.toHaveBeenCalled();
});

it("a short list does not ask for the part", () => {
  show(20);

  expect(loadRowWindow).not.toHaveBeenCalled();
});

it.each([
  ["a short list", 20, "all"],
  ["a long list before its part is there", 150, "start"],
  ["a long list after its part has failed", 150, "all"],
])("%s keeps its place in every browser", async (_what, count, holds) => {
  vi.stubGlobal("scrollY", 500);
  const scrollBy = vi.fn();
  vi.stubGlobal("scrollBy", scrollBy);
  let resized: ResizeObserverCallback = () => undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resized = callback;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  let top = -100;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ top, bottom: 200 }) as DOMRect,
  );
  show(count);
  if (count > 100 && holds === "all") part.reject(new Error("gone"));
  await act(() => Promise.resolve());
  expect(document.querySelector("tbody")).toHaveAttribute("data-rows", holds);

  top = -44;
  act(() => resized([], {} as ResizeObserver));

  expect(scrollBy).toHaveBeenCalledWith({ top: 56, behavior: "instant" });
});
