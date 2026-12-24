import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { FreshnessIndicator, type FreshnessIndicatorProps } from "./freshness-indicator";

const SERVER_TIME = "2026-12-23T06:06:00.000Z";
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(new Date(SERVER_TIME).getTime() - minutes * MINUTE);

const page = (children: ReactNode) => (
  <IntlProvider messages={{ sync: CATALOGUE.sync, time: CATALOGUE.time }}>
    <ServerClockProvider serverTime={SERVER_TIME}>{children}</ServerClockProvider>
  </IntlProvider>
);

/** The state that the API reports, and what the indicator makes of it. */
const TABLE: [string, FreshnessIndicatorProps, string, string][] = [
  ["4 minutes old", { state: "fresh", syncedAt: ago(4) }, "Synced 4 min ago", "circle-check"],
  [
    "exactly 30 minutes old",
    { state: "fresh", syncedAt: ago(30) },
    "Synced 30 min ago",
    "circle-check",
  ],
  ["42 minutes old", { state: "stale", syncedAt: ago(42) }, "42 min old", "clock-alert"],
  ["being synced", { state: "syncing", syncedAt: ago(4) }, "Syncing…", "refresh-cw"],
  ["in the sync error state", { state: "error", syncedAt: ago(4) }, "Sync failed", "circle-x"],
];
/** States outside the table of R-036. */
const OTHERS: typeof TABLE = [
  [
    "being imported",
    { state: "syncing", progress: { done: 37, total: 100 } },
    "Importing 37 of 100",
    "refresh-cw",
  ],
  ["unreadable", { state: "unavailable" }, "Sync status unavailable", "circle-question-mark"],
  ["never synced", { state: "never", syncedAt: null }, "Not synced yet", "circle-minus"],
];
const STATES = [...TABLE, ...OTHERS];

beforeEach(() => {
  vi.useFakeTimers({
    now: new Date(SERVER_TIME),
    toFake: ["Date", "performance", "setInterval", "clearInterval"],
  });
});
afterEach(() => vi.useRealTimers());

describe.each(THEMES)("FreshnessIndicator in the %s theme", (theme) => {
  it.each(STATES)("data that is %s", (_state, props, text, icon) => {
    const { container } = renderInTheme(theme, page(<FreshnessIndicator {...props} />));

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(container.querySelectorAll("svg")).toHaveLength(1);
    expect(container.querySelector("svg")).toHaveClass(`lucide-${icon}`);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("axe finds nothing in any form", async () => {
    const { container } = renderInTheme(
      theme,
      page(
        STATES.map(([state, props]) => (
          <div key={state}>
            <FreshnessIndicator {...props} />
            <FreshnessIndicator {...props} onOpen={vi.fn()} />
            <FreshnessIndicator {...props} onOpen={vi.fn()} iconOnly />
          </div>
        )),
      ),
    );

    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });
});

describe("as a button", () => {
  it.each(STATES)("opens the sync center in every state: %s", (_state, props, text) => {
    const onOpen = vi.fn();
    renderInTheme("light", page(<FreshnessIndicator {...props} onOpen={onOpen} />));

    const button = screen.getByRole("button", { name: text });
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    act(() => {
      button.click();
    });

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("with an icon only, the name and the tooltip hold the text", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    renderInTheme("light", page(<FreshnessIndicator state="error" onOpen={vi.fn()} iconOnly />));
    const button = screen.getByRole("button", { name: "Sync failed" });
    expect(button).toHaveTextContent("");

    await user.tab();

    expect(button).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Sync failed");
  });

  it("shows the progress of an import as text at every width", () => {
    renderInTheme(
      "light",
      page(
        <FreshnessIndicator
          state="syncing"
          progress={{ done: 37, total: 100 }}
          onOpen={vi.fn()}
          iconOnly
        />,
      ),
    );

    expect(screen.getByText("Importing 37 of 100")).toBeInTheDocument();
  });
});

describe("the age", () => {
  it("is right when the browser clock is 3 hours off", () => {
    vi.setSystemTime(new Date(SERVER_TIME).getTime() + 180 * MINUTE);

    renderInTheme("light", page(<FreshnessIndicator state="fresh" syncedAt={ago(4)} />));

    expect(screen.getByText("Synced 4 min ago")).toBeInTheDocument();
  });

  it("keeps growing without a reload and becomes stale, without an announcement", () => {
    const { container } = renderInTheme(
      "light",
      page(<FreshnessIndicator state="fresh" syncedAt={ago(4)} />),
    );

    act(() => {
      vi.advanceTimersByTime(26 * MINUTE);
    });
    expect(screen.getByText("Synced 30 min ago")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(MINUTE);
    });

    expect(screen.getByText("31 min old")).toBeInTheDocument();
    expect(container.querySelector("svg")).toHaveClass("lucide-clock-alert");
    expect(container.querySelector("[aria-live], [role=status], [role=alert]")).toBeNull();
  });

  it("is in the HTML of the server", () => {
    const html = renderToString(page(<FreshnessIndicator state="stale" syncedAt={ago(42)} />));

    expect(html).toContain("42 min old");
  });

  it.each(["fresh", "stale"] as const)("claims nothing when it is unknown: %s", (state) => {
    renderInTheme("light", page(<FreshnessIndicator state={state} syncedAt={null} />));

    expect(screen.getByText("Sync status unavailable")).toBeInTheDocument();
  });
});
