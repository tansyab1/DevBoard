import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { callApi, NoAnswerError } from "@/platform/http/client";
import { renderInTheme } from "@/tests/helpers/theme";
import { States } from "../slots/states";
import type { AppList } from "./app-list";
import { appOf, appsOf, hoursAgo, NOW } from "./apps.fixture";
import { Overview } from "./overview";

vi.mock("@/platform/http/client", { spy: true });
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("../slots/states", () => ({ States: vi.fn(() => null) }));

// Loaded before, so that no test waits for the first import of a part that loads on demand.
beforeAll(() => import("./row-window"));

const { overview, attention, appActions, status, common, sync, time } = CATALOGUE;
const MESSAGES = { overview, attention, appActions, status, common, sync, time };

const listOf = (apps = [appOf(1)], changes: Partial<AppList> = {}): AppList => ({
  apps,
  refresh: null,
  serverTime: NOW,
  ...changes,
});

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

function pageOf(initial: Promise<AppList | null>, client = newClient()) {
  return (
    <QueryClientProvider client={client}>
      <IntlProvider messages={MESSAGES}>
        <ServerClockProvider serverTime={NOW}>
          <main>
            <Overview initial={initial} />
          </main>
        </ServerClockProvider>
      </IntlProvider>
    </QueryClientProvider>
  );
}
async function show(initial: AppList | null, client = newClient()) {
  const loaded = Promise.resolve(initial);
  return act(async () => {
    const page = renderInTheme("light", pageOf(loaded, client));
    await loaded;
    return page;
  });
}

/** The page without its apps, then what `meanwhile` does, and then the apps. */
async function showLater(list: AppList, meanwhile: () => void) {
  const { promise, resolve } = Promise.withResolvers<AppList>();
  await act(() => Promise.resolve(renderInTheme("light", pageOf(promise))));
  meanwhile();
  await act(() => {
    resolve(list);
    return promise;
  });
}

type Answers = Partial<Record<string, () => unknown>>;
/** Answers by path. Everything else fails. */
function answer(answers: Answers) {
  vi.mocked(callApi).mockImplementation(((_: string, path: string) => {
    const give = answers[path];
    return give ? Promise.resolve(give()) : Promise.reject(new NoAnswerError(path));
  }) as never);
}
const listAnswer = (apps = [appOf(1)]) => ({
  data: apps,
  meta: { serverTime: NOW, requestId: "r", total: apps.length, nextCursor: null },
});
const callsOf = (path: string) => vi.mocked(callApi).mock.calls.filter(([, to]) => to === path);
const events = () =>
  callsOf("/api/v1/usage-events").map(([, , input]) => (input as { body: unknown }).body);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  answer({ "/api/v1/usage-events": () => undefined });
  return () => vi.useRealTimers();
});

describe("Overview", () => {
  it("shows the heading, the number of apps, their age and the table", async () => {
    await show(
      listOf([
        appOf(1),
        appOf(2, { freshness: { state: "error", lastSyncedAt: hoursAgo(0.25), errorCode: null } }),
        appOf(3, { freshness: { state: "never", lastSyncedAt: null, errorCode: null } }),
      ]),
    );

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Overview$/);
    expect(screen.getByText("3 apps")).toBeVisible();
    // The oldest one decides, as in the top bar.
    expect(screen.getByText("Synced 15 min ago")).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Apps" })).toHaveClass("sr-only");
    expect(screen.getByRole("region", { name: "Apps" })).toHaveAttribute("aria-busy", "false");
    expect(screen.getAllByRole("rowheader")).toHaveLength(3);
    expect(callsOf("/api/v1/apps")).toHaveLength(0);
  });

  it("a long list holds only the rows near the window", async () => {
    await show(listOf(appsOf(150)));

    await waitFor(() =>
      expect(document.querySelector("tbody")).toHaveAttribute("data-rows", "window"),
    );
    expect(screen.getAllByRole("rowheader").length).toBeLessThan(100);
  });

  it("says nothing about the age while no app was synced", async () => {
    await show(
      listOf([appOf(1, { freshness: { state: "never", lastSyncedAt: null, errorCode: null } })]),
    );

    expect(screen.queryByText(/^Synced/)).toBeNull();
  });

  it("while the data is not there yet, the heading and the table head show, and the region is busy", () => {
    renderInTheme("light", pageOf(new Promise(() => undefined)));

    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    const region = screen.getByRole("region", { name: "Apps" });
    expect(region).toHaveAttribute("aria-busy", "true");
    expect(region.querySelectorAll("tbody tr")).toHaveLength(10);
    expect(screen.getByRole("columnheader", { name: "Last commit" })).toBeVisible();
  });

  it("the bar of the score is full at the highest score of the visible apps", async () => {
    const scored = (number: number, score: number) =>
      appOf(number, { attention: { ...appOf(0).attention, score } });
    await show(listOf([scored(1, 8), scored(2, 2)]));

    const bars = document.querySelectorAll<HTMLElement>("[data-slot=progress-indicator]");
    expect([...bars].map((bar) => bar.style.transform)).toEqual([
      "translateX(0%)",
      "translateX(-75%)",
    ]);
  });

  it("without an app it shows the empty state and no table", async () => {
    await show(listOf([]));

    expect(vi.mocked(States).mock.lastCall?.[0]).toEqual({ state: "empty" });
    expect(screen.queryByRole("table")).toBeNull();
    await waitFor(() =>
      expect(events()).toEqual([
        {
          event: "overview_viewed",
          fields: { appCount: 0, renderMs: expect.any(Number) as number },
        },
      ]),
    );
  });
});

describe("loading again", () => {
  it("the list is loaded again when the breakdown gives another score", async () => {
    const changed = appOf(1, { attention: { ...appOf(1).attention, score: 9 } });
    answer({
      "/api/v1/apps/{appId}/attention": () => ({
        data: { score: 9, isArchived: false, lines: [] },
        meta: { serverTime: NOW },
      }),
      "/api/v1/apps": () => listAnswer([changed]),
      "/api/v1/usage-events": () => undefined,
    });
    await show(listOf());

    const [score = document.body] = screen.getAllByRole("button", { name: /^Attention score 6/ });
    await userEvent.setup().click(score);

    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /^Attention score 9/, hidden: true }).length,
      ).toBeGreaterThan(0),
    );
    expect(callsOf("/api/v1/apps")).toHaveLength(1);
  });

  it("a breakdown that keeps disagreeing loads the list once", async () => {
    answer({
      "/api/v1/apps/{appId}/attention": () => ({
        data: { score: 9, isArchived: false, lines: [] },
        meta: { serverTime: NOW },
      }),
      // A new list each time, with the old score.
      "/api/v1/apps": () => listAnswer([appOf(1, { description: String(Math.random()) })]),
      "/api/v1/usage-events": () => undefined,
    });
    await show(listOf());

    const [score = document.body] = screen.getAllByRole("button", { name: /^Attention score 6/ });
    await userEvent.setup().click(score);
    await waitFor(() => expect(callsOf("/api/v1/apps")).toHaveLength(1));
    for (let turn = 0; turn < 10; turn += 1)
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));

    expect(callsOf("/api/v1/apps")).toHaveLength(1);
  });

  it("every answer corrects the clock", async () => {
    const app = appOf(1, { freshness: { state: "fresh", lastSyncedAt: NOW, errorCode: null } });
    const later = new Date(Date.parse(NOW) + 20 * 60_000).toISOString();
    answer({
      "/api/v1/apps": () => ({
        ...listAnswer([app]),
        meta: { ...listAnswer().meta, serverTime: later },
      }),
    });
    const client = newClient();
    await show(listOf([app]), client);
    expect(screen.queryByText("Synced 20 min ago")).toBeNull();

    await act(() => client.refetchQueries());

    expect(await screen.findByText("Synced 20 min ago")).toBeVisible();
  });

  it("asks for the run that was active when the page opened", async () => {
    const failing = appOf(1, { freshness: { state: "error", lastSyncedAt: NOW, errorCode: null } });
    answer({ "/api/v1/apps": () => listAnswer([failing]) });
    const client = newClient();
    await show(listOf([failing], { refresh: { runId: "run-1", appIds: ["id-1"] } }), client);
    expect(screen.getByRole("row", { name: /app-1/ })).toHaveTextContent("Syncing…");

    await act(() => client.refetchQueries());

    expect(callsOf("/api/v1/sync-runs/{runId}")).toHaveLength(1);
    expect(await screen.findByText("Sync failed")).toBeVisible();
    await act(() => client.refetchQueries());
    expect(callsOf("/api/v1/sync-runs/{runId}")).toHaveLength(1);
  });

  it("when the server could not read the apps, the browser asks for them", async () => {
    answer({ "/api/v1/apps": () => listAnswer() });

    await show(null);

    expect(await screen.findByRole("rowheader")).toBeVisible();
  });

  it("after a failure it shows the error state, and Retry loads again", async () => {
    await show(null);
    await waitFor(() =>
      expect(vi.mocked(States).mock.lastCall?.[0]).toMatchObject({ state: "failed" }),
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(events()).toEqual([]);

    answer({ "/api/v1/apps": () => listAnswer() });
    const props = vi.mocked(States).mock.lastCall?.[0];
    act(() => {
      if (props?.state === "failed") props.onRetry();
    });

    expect(await screen.findByRole("rowheader")).toBeVisible();
  });

  it("a new visit shows what the server has read now, and never something older", async () => {
    const client = newClient();
    const { unmount } = await show(listOf([appOf(1)]), client);
    unmount();

    const later = new Date(Date.parse(NOW) + 1_000).toISOString();
    const second = await show(listOf([appOf(2)], { serverTime: later }), client);
    await waitFor(() => expect(screen.getByRole("rowheader")).toHaveTextContent("app-2"));
    second.unmount();

    // The router of Next.js can show an earlier answer again.
    await show(listOf([appOf(1)]), client);
    expect(screen.getByRole("rowheader")).toHaveTextContent("app-2");
  });
});

describe("overview_viewed is stored once per visit with app_count and render_ms", () => {
  const VIEWED = {
    event: "overview_viewed",
    fields: { appCount: 3, renderMs: expect.any(Number) as number },
  };

  const renderTime = () => (events()[0] as typeof VIEWED).fields.renderMs;
  /** Sets the clock of the page forward, now and with the function that it returns. */
  function moveClock(by: number) {
    const now = performance.now.bind(performance);
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now() + by);
    return (later: number) => void clock.mockImplementation(() => now() + later);
  }

  it("once, also in strict mode and after the list was loaded again", async () => {
    answer({
      "/api/v1/usage-events": () => undefined,
      "/api/v1/apps": () => listAnswer(appsOf(5)),
    });
    const client = newClient();
    const loaded = Promise.resolve(listOf(appsOf(3)));
    await act(async () => {
      renderInTheme("light", <StrictMode>{pageOf(loaded, client)}</StrictMode>);
      await loaded;
    });
    await waitFor(() => expect(events()).toEqual([VIEWED]));

    await act(() => client.refetchQueries());

    expect(await screen.findByText("5 apps")).toBeVisible();
    for (let frame = 0; frame < 3; frame += 1)
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    expect(events()).toHaveLength(1);
  });

  it("counts from the request in a page that the server has sent, and else from the visit", async () => {
    const move = moveClock(100_000);
    await showLater(listOf(appsOf(3)), () => move(120_000));
    await waitFor(() => expect(events()).toEqual([VIEWED]));
    expect(renderTime()).toBeGreaterThanOrEqual(20_000);
    expect(renderTime()).toBeLessThan(100_000);

    vi.mocked(callApi).mockClear();
    const container = document.createElement("div");
    document.body.append(container);
    const loaded = Promise.resolve(listOf(appsOf(3)));
    const waiting = pageOf(loaded);
    container.innerHTML = renderToString(waiting);
    const root = await act(async () => {
      const hydrated = hydrateRoot(container, waiting, { onRecoverableError: () => undefined });
      await loaded;
      return hydrated;
    });
    await waitFor(() => expect(events()).toEqual([VIEWED]));
    expect(renderTime()).toBeGreaterThanOrEqual(120_000);
    act(() => root.unmount());
    container.remove();
  });

  it("the longest time is that of the contract, and a failure is no error of the page", async () => {
    answer({});
    const move = moveClock(0);
    await showLater(listOf(), () => move(9_000_000));

    await waitFor(() =>
      expect(events()).toEqual([
        { event: "overview_viewed", fields: { appCount: 1, renderMs: 600_000 } },
      ]),
    );
    expect(screen.getByRole("table")).toBeVisible();
  });

  it("a visit that ends before the table is painted stores nothing", async () => {
    vi.stubGlobal("requestAnimationFrame", () => 7);
    const cancel = vi.fn();
    vi.stubGlobal("cancelAnimationFrame", cancel);

    const { unmount } = await show(listOf());
    unmount();

    expect(cancel).toHaveBeenCalledWith(7);
    expect(events()).toEqual([]);
  });
});
