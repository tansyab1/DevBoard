import { act, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, Suspense } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { FORMATS, LOCALE } from "@/i18n/config";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { DateTimeText, RelativeTime } from "./date-time-text";

const SERVER_TIME = "2026-12-23T06:06:00.000Z";
const SYNCED_AT = new Date("2026-12-23T06:02:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function page(children: ReactNode, serverTime = SERVER_TIME) {
  return (
    <IntlProvider messages={{ time: CATALOGUE.time }}>
      <ServerClockProvider serverTime={serverTime}>{children}</ServerClockProvider>
    </IntlProvider>
  );
}

function useBrowserZone(timeZone: string) {
  const options = new Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...options,
    timeZone,
  });
}

const roots: Root[] = [];
/** Puts the HTML of the server in the document and hydrates it with `client`. */
function hydrate(server: ReactNode, client = server) {
  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(server);
  const before = container.innerHTML;
  const onRecoverableError = vi.fn();
  const start = () =>
    act(() => {
      roots.push(hydrateRoot(container, client, { onRecoverableError }));
    });
  return { container, before, onRecoverableError, start };
}

beforeEach(() => {
  // Not `Intl`: the fake one would hide the time zone that `useBrowserZone` sets.
  vi.useFakeTimers({
    now: new Date(SERVER_TIME),
    toFake: ["Date", "performance", "setInterval", "clearInterval"],
  });
  useBrowserZone("Asia/Ho_Chi_Minh");
});
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("DateTimeText", () => {
  it("DateTimeText prints the date as visible text in a time element", () => {
    render(page(<DateTimeText at={SYNCED_AT} />));

    const time = screen.getByText("23 Dec 2026, 13:02 GMT+7");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("datetime", "2026-12-23T06:02:00.000Z");
    expect(time).not.toHaveClass("invisible");
    expect(time).not.toHaveAttribute("title");
  });

  it("formats in Asia/Ho_Chi_Minh, also when the day differs from UTC", () => {
    const at = new Date("2026-12-31T17:30:00Z");
    render(
      page(
        <>
          <DateTimeText at={at} format="day" />
          <DateTimeText at={at} format="clock" />
        </>,
      ),
    );

    expect(screen.getByText("1 Jan 2027")).toBeInTheDocument();
    expect(screen.getByText("00:30")).toBeInTheDocument();
  });

  it.each([
    ["2026-03-29T00:59:00Z", "29 Mar 2026, 01:59 CET"],
    ["2026-03-29T01:00:00Z", "29 Mar 2026, 03:00 CEST"],
    ["2026-10-25T00:30:00Z", "25 Oct 2026, 02:30 CEST"],
    ["2026-10-25T01:30:00Z", "25 Oct 2026, 02:30 CET"],
  ])("tells the two sides of a clock change apart: %s", (at, expected) => {
    useBrowserZone("Europe/Berlin");

    render(page(<DateTimeText at={new Date(at)} />));

    expect(screen.getByRole("time")).toHaveTextContent(expected);
  });

  it("holds the place of the date, but shows none, before hydration", () => {
    useBrowserZone("Europe/Berlin");
    const { container, before, onRecoverableError, start } = hydrate(
      page(<DateTimeText at={SYNCED_AT} className="text-muted-foreground" />),
    );
    const time = container.querySelector("time");

    // `invisible` keeps the box, and hides the text from readers and from screen readers.
    expect(time).toHaveClass("invisible", "whitespace-nowrap", "text-muted-foreground");
    // As wide as the usual result. "UTC" is narrower, and the row could then wrap after hydration.
    expect(before).toContain("23 Dec 2026, 13:02 GMT+7");

    start();

    expect(container.querySelector("time")).toBe(time);
    expect(time).toHaveClass("whitespace-nowrap", "text-muted-foreground");
    expect(time).not.toHaveClass("invisible");
    expect(time).toHaveTextContent("23 Dec 2026, 07:02 CET");
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it("hydrates without a mismatch when the page around it already has the local time zone", () => {
    const inZone = (timeZone: string) => (
      <NextIntlClientProvider
        locale={LOCALE}
        formats={FORMATS}
        timeZone={timeZone}
        messages={{ time: CATALOGUE.time }}
      >
        <Suspense>
          <DateTimeText at={SYNCED_AT} />
        </Suspense>
      </NextIntlClientProvider>
    );
    const { container, onRecoverableError, start } = hydrate(
      inZone("UTC"),
      inZone("Europe/Berlin"),
    );

    start();

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector("time")).toHaveTextContent("23 Dec 2026, 07:02 CET");
  });
});

describe("RelativeTime", () => {
  it("shows the age, and gives the local date to screen readers and in a tooltip", async () => {
    vi.useRealTimers();
    const { container } = render(page(<RelativeTime at={SYNCED_AT} />));

    expect(screen.getByRole("time")).toHaveAttribute("datetime", "2026-12-23T06:02:00.000Z");
    const visible = screen.getByText("4 min ago");
    expect(visible).toHaveAttribute("aria-hidden", "true");
    expect(visible).toHaveAttribute("title", "23 Dec 2026, 13:02 GMT+7");
    expect(screen.getByText("4 min ago · 23 Dec 2026, 13:02 GMT+7")).toHaveClass("sr-only");
    await expectNoAxeViolations(container);
  });

  it("shows the age of the server before hydration, and no date", () => {
    const { container, before, onRecoverableError, start } = hydrate(
      page(<RelativeTime at={SYNCED_AT} />),
    );

    expect(before).toContain("4 min ago");
    expect(before).not.toContain("UTC");
    expect(before).not.toContain("title=");

    start();

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector("[title]")).toHaveTextContent("4 min ago");
  });

  it.each([-3 * HOUR, 3 * HOUR])("is right with a browser clock that is %i ms off", (error) => {
    vi.setSystemTime(Date.parse(SERVER_TIME) + error);

    render(page(<RelativeTime at={SYNCED_AT} />));

    expect(screen.getByText("4 min ago")).toBeInTheDocument();
  });

  it("keeps growing without a reload, with one timer for 200 of them and no announcement", () => {
    const { container } = render(
      page(Array.from({ length: 200 }, (_, index) => <RelativeTime key={index} at={SYNCED_AT} />)),
    );
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersByTime(3 * MINUTE);
    });

    expect(screen.getAllByText("7 min ago")).toHaveLength(200);
    expect(vi.getTimerCount()).toBe(1);
    expect(container.querySelector("[aria-live], [role=status], [role=alert]")).toBeNull();
  });

  it("follows a newer server time of the page", () => {
    const { rerender } = render(page(<RelativeTime at={SYNCED_AT} />));

    rerender(page(<RelativeTime at={SYNCED_AT} />, "2026-12-23T06:44:00.000Z"));

    expect(screen.getByText("42 min ago")).toBeInTheDocument();
  });

  it("refuses to work without the time of the server", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() =>
      render(
        <IntlProvider messages={{ time: CATALOGUE.time }}>
          <RelativeTime at={SYNCED_AT} />
        </IntlProvider>,
      ),
    ).toThrow("ServerClockProvider");
  });
});
