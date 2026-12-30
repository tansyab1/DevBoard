import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import type { ShownApp } from "../application/get-app";
import { AppHeader, AppHeaderSkeleton, type AppHeaderProps, AppLoadFailed } from "./header";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { appDetail, common, status, sync, time, appActions } = CATALOGUE;
const MESSAGES = { appDetail, common, status, sync, time, appActions };
const NOW = "2026-12-23T06:05:00.000Z";

const ALL: ShownApp = {
  id: "id-1",
  owner: "octo",
  name: "trail-notes",
  description: "Keeps the notes of long hikes",
  status: "released",
  statusSource: "derived",
  topics: ["hiking", "offline"],
  stars: 1_234,
  forks: 1,
  licence: "MIT",
  lastCommitAt: "2026-12-22T07:05:00.000Z",
  freshness: { state: "fresh", lastSyncedAt: "2026-12-23T06:02:00.000Z", errorCode: null },
  lastSyncError: null,
  links: [
    { type: "github", label: "Repository", url: "https://github.com/octo/trail-notes" },
    { type: "homepage", label: "Live site", url: "https://trail.example" },
    { type: "docs", label: "Docs", url: "https://docs.trail.example/a" },
    {
      ...{
        type: "package",
        label: "@octo/trail",
        url: "https://www.npmjs.com/package/@octo/trail",
      },
      package: { registry: "npm", version: "2.1.0" },
    },
    { type: "custom", label: "Board", url: "https://github.com/orgs/octo/projects/1" },
  ],
};
/** What an app has before its first sync. */
const BARE: ShownApp = {
  ...ALL,
  ...{ description: null, topics: [], stars: null, forks: null, licence: null },
  ...{ lastCommitAt: null, links: ALL.links.slice(0, 1) },
  freshness: { state: "never", lastSyncedAt: null, errorCode: null },
};

const pageOf = (props: Partial<AppHeaderProps>) => (
  <IntlProvider messages={MESSAGES}>
    <ServerClockProvider serverTime={NOW}>
      <main>
        <AppHeader app={ALL} {...props} />
      </main>
    </ServerClockProvider>
  </IntlProvider>
);
const show = (app: Partial<ShownApp> = {}, slots: Omit<Partial<AppHeaderProps>, "app"> = {}) =>
  render(pageOf({ app: { ...ALL, ...app }, ...slots }));
const text = () => screen.getByRole("main").textContent.replaceAll("\u00a0", " ");
const freshness = (state: ShownApp["freshness"]["state"], changes = {}) => ({
  freshness: { ...ALL.freshness, state, ...changes },
});

beforeEach(() => {
  vi.stubEnv("TZ", "Asia/Ho_Chi_Minh");
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  return () => vi.useRealTimers();
});

describe("the header of S3", () => {
  it("all fields and links", () => {
    show();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^trail-notes$/);
    for (const part of [
      "Keeps the notes of long hikes",
      "Released",
      "Derived",
      "1,234 stars",
      "1 fork",
      "Licence: MIT",
    ])
      expect(text()).toContain(part);
    const topics = within(screen.getByRole("list", { name: "Topics" })).getAllByRole("listitem");
    expect(topics.map(({ textContent }) => textContent)).toEqual(["hiking", "offline"]);
    expect(screen.getAllByRole("link")).toHaveLength(5);
    expect(screen.getByRole("link", { name: /trail-?/ })).toHaveAccessibleName(
      "npm @octo/trail 2.1.0 (opens external site)",
    );
  });

  it("missing fields leave no gap", () => {
    show(BARE);
    expect(text()).toBe("trail-notesReleased DerivedNot synced yetRepository (opens GitHub)");
    expect(screen.queryByRole("list", { name: "Topics" })).toBeNull();
    expect(document.querySelectorAll("time")).toHaveLength(0);
    const empty = [...document.querySelectorAll("main :not(svg, svg *)")].filter(
      (element) => element.textContent === "" && !element.querySelector("svg"),
    );
    expect(empty).toEqual([]);
  });

  it("zero stars and forks are numbers and show", () => {
    show({ stars: 0, forks: 0 });
    expect(text()).toContain("0 stars");
    expect(text()).toContain("0 forks");
  });

  it("relative and absolute date are visible text", () => {
    show();
    expect(text()).toContain("Last commit 23 h ago · 22 Dec 2026, 14:05 GMT+7");
    expect(text()).toContain("Synced 3 min ago · 23 Dec 2026, 13:02 GMT+7");
    const times = [...document.querySelectorAll("time")];
    expect(times.map(({ dateTime }) => dateTime)).toEqual([
      ALL.lastCommitAt,
      ALL.freshness.lastSyncedAt,
    ]);
    for (const time of times) expect(time).not.toHaveClass("invisible", "sr-only");
  });

  it("the server prints the ages, and holds the place of the dates without showing another zone", () => {
    const html = document.createElement("div");
    html.innerHTML = renderToString(pageOf({}));
    const times = [...html.querySelectorAll("time")];
    expect(times).toHaveLength(2);
    for (const time of times) expect(time).toHaveClass("invisible");
    times.forEach((time) => time.remove());
    expect(html).toHaveTextContent("Last commit 23 h ago ·");
    expect(html).toHaveTextContent("Synced 3 min ago ·");
    expect(html.textContent).not.toContain("UTC");
  });

  it("the browser takes over the HTML of the server without a difference", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const container = document.createElement("div");
    container.innerHTML = renderToString(pageOf({}));
    document.body.append(container);
    await act(() => Promise.resolve(void render(pageOf({}), { container, hydrate: true })));
    expect(error).not.toHaveBeenCalled();
    expect(container).toHaveTextContent("23 Dec 2026, 13:02 GMT+7");
    container.remove();
  });

  it.each([
    ["stale", "2 h old · 23 Dec 2026, 11:05 GMT+7"],
    ["syncing", "Syncing… Synced 2 h ago · 23 Dec 2026, 11:05 GMT+7"],
    ["error", "Sync failed Synced 2 h ago · 23 Dec 2026, 11:05 GMT+7"],
  ] as const)("the age and the date also show in the state %s", (state, shown) => {
    show(freshness(state, { lastSyncedAt: "2026-12-23T04:05:00.000Z" }));
    expect(text()).toContain(shown);
  });

  it.each(["syncing", "error", "never"] as const)(
    "no date of a sync that never was: %s",
    (state) => {
      show({ lastCommitAt: null, ...freshness(state, { lastSyncedAt: null }) });
      expect(document.querySelector("time")).toBeNull();
      expect(text()).not.toContain("Synced");
    },
  );

  it("external links have rel and a suffix", () => {
    show();
    for (const link of screen.getAllByRole("link")) {
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAccessibleName(
        link.getAttribute("href")?.startsWith("https://github.com/")
          ? /\(opens GitHub\)$/
          : /\(opens external site\)$/,
      );
    }
  });

  it("an address that is none gives no link", () => {
    show({
      links: [
        { type: "docs", label: "Script", url: "javascript:alert(1)" },
        { type: "custom", label: "Nothing", url: "nothing" },
      ],
    });
    expect(screen.queryByRole("link")).toBeNull();
    expect(text()).not.toMatch(/Script|Nothing/);
    expect(document.querySelectorAll("ul")).toHaveLength(1);
  });

  it("a package without a known version or registry shows what is known", () => {
    const [, , , npm] = ALL.links;
    if (!npm) throw new Error("The fixture has no package.");
    show({
      links: [
        { ...npm, package: { registry: "pypi", version: null } },
        { type: "package", label: "own", url: "https://packages.example/own" },
      ],
    });
    expect(screen.getAllByRole("link").map(({ textContent }) => textContent)).toEqual([
      "PyPI @octo/trail (opens external site)",
      "Package own (opens external site)",
    ]);
  });

  it("the source of the status is in words, and the button explains the rule", async () => {
    vi.useRealTimers();
    show({ statusSource: "config" });
    expect(text()).toContain("set in .devboard.yml");

    await userEvent.setup().click(screen.getByRole("button", { name: "How status is derived" }));

    const help = screen.getByRole("dialog", { name: "How status is derived" });
    expect(
      within(help)
        .getAllByRole("listitem")
        .map((rule) => rule.textContent),
    ).toEqual([
      "Archived The repository is archived on GitHub.",
      `Idea ${appDetail.header.rules.idea}`,
      `Building ${appDetail.header.rules.building}`,
      `Released ${appDetail.header.rules.released}`,
      `Maintained ${appDetail.header.rules.maintained}`,
    ]);
    expect(help).toHaveTextContent("To set the status yourself, add it to .devboard.yml");
    await expectNoAxeViolations(document.body);
  });

  it.each(["fresh", "error"] as const)(
    "a failed last sync names the reason without a number, in the state %s",
    (state) => {
      show({ ...freshness(state), lastSyncError: "github_error" });
      expect(text()).toContain("Last sync failed: GitHub returned an error.");
      expect(text()).not.toMatch(/\b50\d\b/);
    },
  );

  it("a sync that has not failed says nothing about a failure", () => {
    show();
    expect(text()).not.toContain("failed");
  });

  it("the slots stand in the line of the sync, behind the failure and under the header", () => {
    const slots = {
      refresh: <button type="button">refresh-slot</button>,
      actions: <button type="button">actions-slot</button>,
      retry: <button type="button">retry-slot</button>,
      warning: <p>warning-slot</p>,
    };
    show({}, slots);
    expect(text()).toMatch(/GMT\+7refresh-slotactions-slot.*warning-slot$/);
    expect(text()).not.toContain("retry-slot");
  });

  it("the way to try again stands only behind a failure", () => {
    show({ lastSyncError: "timeout" }, { retry: <button type="button">retry-slot</button> });
    expect(text()).toContain("Last sync failed: the sync took too long.retry-slot");
  });

  it.each(THEMES)(
    "has no axe finding and keeps the focus outline in the %s theme",
    async (theme) => {
      vi.useRealTimers();
      renderInTheme(theme, pageOf({ app: { ...ALL, lastSyncError: "github_error" } }));
      await expectNoAxeViolations(document.body);
      expect(focusOverrides(document.body)).toEqual([]);
    },
  );
});

describe("before and without the app", () => {
  const mainWith = (part: ReactNode) => (
    <IntlProvider messages={MESSAGES}>
      <main tabIndex={-1}>{part}</main>
    </IntlProvider>
  );
  const showPart = (part: ReactNode) => render(mainWith(part));

  it("the skeleton is busy and has no text", () => {
    showPart(<AppHeaderSkeleton />);
    expect(
      document.querySelector("[aria-busy=true]")?.querySelector("[data-slot=skeleton]"),
    ).toBeTruthy();
    expect(text()).toBe("");
  });

  it("the failure names the app and offers two ways on", async () => {
    refresh.mockReset();
    vi.useRealTimers();
    const { rerender } = showPart(<AppLoadFailed app="octo/trail-notes" />);
    expect(text()).toContain(
      "Couldn't load octo/trail-notes. Your data is safe — this is a display error.",
    );
    expect(screen.getByRole("link", { name: "Go to overview" })).toHaveAttribute("href", "/");
    expect(document.querySelector("[data-slot=app-load-failed]")).toHaveAttribute(
      "data-variant",
      "destructive",
    );
    await expectNoAxeViolations(document.body);

    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledOnce();

    // The app has come, so the button is gone, and the focus would go with it.
    rerender(mainWith("trail-notes"));
    expect(screen.getByRole("main")).toHaveFocus();
  });

  it("a page that is left without Retry does not move the focus", () => {
    const { rerender } = showPart(<AppLoadFailed app="octo/trail-notes" />);
    rerender(mainWith("another page"));
    expect(document.body).toHaveFocus();
  });
});
