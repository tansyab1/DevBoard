import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreshnessIndicator } from "@/components/devboard/freshness-indicator";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import type { components } from "@/platform/http/api-types.gen";
import { useFreshness } from "./use-freshness";

type Schemas = components["schemas"];
type Status = Schemas["SyncStatus"];

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const START = Date.parse("2026-12-23T06:06:00.000Z");
const RUN = "run-1";
/** The time of the server moves on with the timers of the test. */
let started: number;
const serverNow = () => START + performance.now() - started;

const statusWith = (
  state: Schemas["Freshness"]["state"],
  minutesOld: number | null,
  activeRun: Status["activeRun"] = null,
): Status => ({
  global: {
    state,
    lastSyncedAt: minutesOld === null ? null : new Date(START - minutesOld * MINUTE).toISOString(),
    errorCode: null,
  },
  ...{ appsInError: 0, activeRun, apps: [] },
});
const importing = (finished: number): Status["activeRun"] => ({
  ...{ id: RUN, kind: "import", total: 100, finished },
});
const runWith = (
  succeeded: number,
  status: Schemas["SyncRun"]["status"] = "running",
): Schemas["SyncRun"] => ({
  ...{ id: RUN, kind: "import", status, total: 100, succeeded, failed: 1, items: [] },
  ...{ startedAt: new Date(START).toISOString(), finishedAt: null },
});

const answer = (data: unknown, at = serverNow()) =>
  Response.json({ data, meta: { serverTime: new Date(at).toISOString() } });
const refusal = (status: number, code: string) =>
  Response.json(
    { code, status, title: code, requestId: "0198f2c4-7d1e-7c3a-9b52-3f6a1c2d4e5f" },
    { status },
  );

type Handler = () => Response | Promise<Response>;
let onStatus: Handler;
let onRun: Handler;
let calls: string[];
const callsOf = (part: string) => calls.filter((url) => url.includes(part)).length;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"],
  });
  started = performance.now();
  calls = [];
  onStatus = () => answer(statusWith("fresh", 4));
  onRun = () => answer(runWith(36));
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (address) => {
      const url = address as string;
      calls.push(url);
      return url.includes("/sync-status") ? onStatus() : onRun();
    }),
  );
});
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Example() {
  const freshness = useFreshness();
  return freshness ? <FreshnessIndicator {...freshness} /> : <p>Loading</p>;
}
async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <IntlProvider messages={{ sync: CATALOGUE.sync, time: CATALOGUE.time }}>
      <QueryClientProvider client={client}>
        <ServerClockProvider serverTime={new Date(START).toISOString()}>
          <Example />
        </ServerClockProvider>
      </QueryClientProvider>
    </IntlProvider>,
  );
  await pass(0);
  return client;
}
/** Then the answers that arrived reach the page, which takes 5 ms. */
const pass = async (ms: number) => {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      // The body of an answer is read outside the timers.
      await new Promise((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(1);
    });
  }
};
const expectText = (text: string) => expect(screen.getByText(text)).toBeInTheDocument();

describe("the age", () => {
  it("shows no state before the first answer", async () => {
    onStatus = () => new Promise<Response>(() => {});
    await show();

    expectText("Loading");
  });

  it("keeps growing without answers", async () => {
    await show();
    expectText("Synced 4 min ago");
    onStatus = () => refusal(500, "internal_error");

    await pass(10 * MINUTE);
    expectText("Synced 14 min ago");
    await pass(28 * MINUTE);
    expectText("42 min old");
  });

  it("is corrected every 60 s", async () => {
    await show();
    onStatus = () => answer(statusWith("fresh", 0));

    await pass(59 * SECOND);
    expect(callsOf("/sync-status")).toBe(1);
    await pass(SECOND);
    expect(callsOf("/sync-status")).toBe(2);
    expectText("Synced 1 min ago");
  });

  it("is corrected when the tab becomes visible", async () => {
    await show();
    onStatus = () => answer(statusWith("stale", 42));
    await pass(5 * SECOND);

    act(() => void window.dispatchEvent(new Event("visibilitychange")));
    await pass(0);

    expect(callsOf("/sync-status")).toBe(2);
    expectText("42 min old");
  });

  it("follows the clock of the server, also after the computer slept", async () => {
    await show();
    // The stopwatch of the browser stood still for 3 hours.
    onStatus = () => answer(statusWith("stale", 4), serverNow() + 180 * MINUTE);

    await pass(MINUTE);

    expectText("3 h old");
  });

  it("does not use the date of the browser", async () => {
    vi.setSystemTime(START + 180 * MINUTE);
    await show();

    expectText("Synced 4 min ago");
  });

  it("asks also while the browser thinks that it is offline", async () => {
    onlineManager.setOnline(false);
    await show();

    expectText("Synced 4 min ago");
  });

  it("asks for one app only, because the header names none", async () => {
    await show();

    expect(calls).toEqual(["/api/v1/sync-status?limit=1"]);
  });
});

describe("the status cannot be read", () => {
  it("unavailable", async () => {
    onStatus = () => refusal(500, "internal_error");
    await show();

    expectText("Sync status unavailable");
  });

  it("comes back with the next answer", async () => {
    onStatus = () => refusal(500, "internal_error");
    await show();
    onStatus = () => answer(statusWith("fresh", 4));
    await pass(MINUTE);

    expectText("Synced 5 min ago");
  });

  // An age is still true without an answer. That a sync still runs, or that none has run, is a guess.
  it.each([
    ["syncing", statusWith("syncing", 4)],
    ["never", statusWith("never", null)],
    ["an import", statusWith("never", null, importing(37))],
  ])("later: %s is not claimed any more", async (_name, status) => {
    onStatus = () => answer(status);
    await show();
    expect(screen.queryByText("Sync status unavailable")).toBeNull();
    onStatus = () => refusal(500, "internal_error");
    onRun = () => refusal(500, "internal_error");

    await pass(MINUTE);

    expectText("Sync status unavailable");
  });

  it("tells the pages when the session has ended", async () => {
    onStatus = () => refusal(401, "unauthenticated");
    const client = await show();

    const [query] = client.getQueryCache().getAll();
    expect(query?.state.error).toMatchObject({ code: "unauthenticated" });
  });
});

describe("a run", () => {
  it("of an import shows its progress, which is asked for every 2 s", async () => {
    onStatus = () => answer(statusWith("never", null, importing(30)));
    onRun = () => answer(runWith(36));
    await show();
    expectText("Importing 37 of 100");
    onRun = () => answer(runWith(41));

    await pass(2 * SECOND);

    expectText("Importing 42 of 100");
    expect(callsOf("/sync-runs/run-1")).toBe(2);
    expect(callsOf("/sync-status")).toBe(1);
  });

  it("shows the numbers of the status while the run cannot be read", async () => {
    onStatus = () => answer(statusWith("never", null, importing(37)));
    onRun = () => refusal(500, "internal_error");
    await show();

    expectText("Importing 37 of 100");
  });

  it.each([
    ["has ended", () => answer(runWith(99, "completed"))],
    ["is gone", () => refusal(404, "not_found")],
  ])("that %s makes the status load at once, and is not asked for again", async (_name, end) => {
    onStatus = () => answer(statusWith("never", null, importing(99)));
    await show();
    onStatus = () => answer(statusWith("fresh", 0));
    onRun = end;

    await pass(2 * SECOND);
    expectText("Synced just now");
    const asked = callsOf("/sync-runs/");
    await pass(20 * SECOND);

    expect(callsOf("/sync-runs/")).toBe(asked);
    expect(callsOf("/sync-status")).toBe(2);
  });

  it("that has ended is asked for only once, also while the status fails", async () => {
    onStatus = () => answer(statusWith("never", null, importing(99)));
    await show();
    onStatus = () => refusal(429, "rate_limited");
    onRun = () => answer(runWith(99, "completed"));
    await pass(2 * SECOND);
    const asked = calls.length;

    await pass(20 * SECOND);

    expect(calls).toHaveLength(asked);
  });

  it("of a refresh leaves the age", async () => {
    onStatus = () =>
      answer(statusWith("fresh", 4, { id: RUN, kind: "refresh_all", total: 9, finished: 2 }));
    await show();

    expectText("Synced 4 min ago");
  });

  it("does not exist without an activeRun", async () => {
    onStatus = () => answer(statusWith("syncing", 4));
    await show();
    await pass(10 * SECOND);

    expectText("Syncing…");
    expect(callsOf("/sync-runs/")).toBe(0);
  });
});
