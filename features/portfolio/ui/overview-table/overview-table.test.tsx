import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { callApi } from "@/platform/http/client";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES, type Theme } from "@/tests/helpers/theme";
import { appOf, appsOf, NOW } from "./apps.fixture";
import { OverviewTable } from "./overview-table";
import type { OverviewTableProps } from "./table-of-rows";
import { TableSkeleton } from "./table-skeleton";
import type { ListFacts, OverviewView } from "./view";

vi.mock("@/platform/http/client", { spy: true });

const { overview, attention, appActions, status, common, sync, time } = CATALOGUE;
const MESSAGES = { overview, attention, appActions, status, common, sync, time };

const queries = new QueryClient();

// Loaded before, so that no test waits for the first import of a part that loads on demand.
beforeAll(() => import("./row-window"));

const tableRows = () => document.querySelector("tbody");

type Changes = Partial<OverviewView> & Partial<ListFacts>;

function tableOf({ apps = [appOf(1)], ...changes }: Changes) {
  const { sort = "attention", onSort, areDescriptionsFull = false, ...facts } = changes;
  const props: OverviewTableProps = {
    view: { apps, sort, onSort, areDescriptionsFull, layout: "table" },
    facts: {
      appCount: apps.length,
      highestScore: 12,
      refreshingApps: new Set(),
      onOtherScore: () => undefined,
      ...facts,
    },
  };
  return (
    <QueryClientProvider client={queries}>
      <IntlProvider messages={MESSAGES}>
        <ServerClockProvider serverTime={NOW}>
          <main>
            <OverviewTable {...props} />
          </main>
        </ServerClockProvider>
      </IntlProvider>
    </QueryClientProvider>
  );
}
const show = (changes: Changes = {}, theme: Theme = "light") =>
  renderInTheme(theme, tableOf(changes));
/** A list with a window is a part that loads on demand. */
async function showLong(changes: Changes) {
  const shown = show(changes);
  await waitFor(() => expect(tableRows()).toHaveAttribute("data-rows", "window"));
  return shown;
}

const rowOf = (name: string) => {
  const row = screen.getByRole("rowheader", { name: new RegExp(`^${name}\\b`) }).closest("tr");
  if (!row) throw new Error(`No row of ${name}`);
  return row;
};
const headerRow = () =>
  screen.getByRole("columnheader", { name: "Status" }).parentElement ?? document.body;
/** The link of the name, which is the first one of a row. */
const nameLink = (index: number) =>
  screen.getByRole("link", { name: `app-${index} octo/app-${index}` });
const indices = () =>
  [...document.querySelectorAll<HTMLElement>("tr[data-index]")].map((row) =>
    Number(row.dataset.index),
  );
/** What one of the two layouts shows. The style sheet hides the parts of the other one. */
function textIn(row: HTMLElement, layout: "wide" | "compact"): string {
  const copy = row.cloneNode(true) as HTMLElement;
  const other = layout === "wide" ? "compact" : "wide";
  copy.querySelectorAll(`[data-layout=${other}]`).forEach((part) => part.remove());
  return copy.textContent.replace(/\s+/g, " ");
}

function scrollTo(top: number) {
  vi.stubGlobal("scrollY", top);
  act(() => void fireEvent.scroll(window));
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  return () => vi.useRealTimers();
});

describe("every FR-5 field in both layouts", () => {
  it.each(["wide", "compact"] as const)("%s", (layout) => {
    show({
      apps: [
        appOf(1, {
          statusSource: "config",
          attention: {
            score: 7,
            needsAttention: true,
            reason: "PR #42 has waited 10 days",
            oldestWaitingSince: NOW,
          },
        }),
      ],
    });

    const row = rowOf("app-1");
    const text = textIn(row, layout);
    for (const part of ["app-1", "octo/app-1", "What app-1 does", "Released", "v1.1.0"])
      expect(text).toContain(part);
    for (const part of [".devboard.yml", "3 d ago", "5 h ago", "PR #42 has waited 10 days"])
      expect(text).toContain(part);
    expect(text).toContain(layout === "wide" ? "1,240" : "1,240 issues");
    expect(text).toContain(layout === "wide" ? "3" : "3 PRs");
    if (layout === "compact") expect(text).toContain("3 PRs to review, 1,240 open issues");
    const scores = within(row).getAllByRole("button", { name: /^Attention score 7,/ });
    expect(scores.filter((score) => score.closest(`[data-layout=${layout}]`))).toHaveLength(1);
  });

  it("the name leads to the app, and its accessible name keeps the repository", () => {
    show();

    const link = screen.getByRole("link", { name: "app-1 octo/app-1" });
    expect(link).toHaveAttribute("href", "/apps/octo/app-1");
  });

  it("three links in the wide layout, and the repository in both", () => {
    show();

    const links = within(rowOf("app-1")).getAllByRole("link").slice(1);
    expect(
      links.map((link) => [link.getAttribute("aria-label"), link.getAttribute("href")]),
    ).toEqual([
      ["Repository (opens GitHub)", "https://github.com/octo/app-1"],
      ["Live site (opens external site)", "https://app-1.example"],
      ["Package (opens external site)", "https://www.npmjs.com/package/app-1"],
    ]);
    expect(links.map((link) => link.closest("[data-layout]")?.getAttribute("data-layout"))).toEqual(
      [undefined, "wide", "wide"],
    );
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("a link that is no web address is left out", () => {
    show({
      apps: [
        appOf(1, {
          links: [
            { type: "github", label: "Repository", url: "https://github.com/octo/app-1" },
            { type: "homepage", label: "Live site", url: "javascript:alert(1)" },
            { type: "package", label: "x", url: "not an address" },
          ],
        }),
      ],
    });

    expect(within(rowOf("app-1")).getAllByRole("link")).toHaveLength(2);
  });

  it("a site of .devboard.yml counts as the live site", () => {
    show({
      apps: [appOf(1, { links: [{ type: "site", label: "Home", url: "https://a.example" }] })],
    });

    expect(screen.getByRole("link", { name: "Live site (opens external site)" })).toBeVisible();
  });

  it("Full descriptions removes the clamp", () => {
    const { unmount } = show();
    expect(screen.getByText("What app-1 does").parentElement).toHaveClass("truncate");
    unmount();

    show({ areDescriptionsFull: true });
    expect(screen.getByText("What app-1 does").parentElement).not.toHaveClass("truncate");
  });
});

it("missing values have a text", () => {
  show({ apps: [appOf(1, { description: null, latestRelease: null, lastCommitAt: null })] });

  for (const text of ["No description", "No releases", "No commits"]) {
    const missing = within(rowOf("app-1")).getByText(text);
    expect(missing).toHaveClass("sr-only");
    expect(missing.previousElementSibling).toHaveTextContent(/^—$/);
    expect(missing.previousElementSibling).toHaveAttribute("aria-hidden", "true");
  }
});

it("an app can need attention without a reason", () => {
  show({ apps: [appOf(1, { attention: { ...appOf(1).attention, needsAttention: true } })] });

  expect(rowOf("app-1")).toHaveTextContent("Needs attention");
});

it("the name of a row is its app, and the rest describes it", () => {
  show({ apps: [appOf(1, { attention: { ...appOf(1).attention, needsAttention: true } })] });

  const header = screen.getByRole("rowheader");
  expect(header).toHaveAccessibleName("app-1 octo/app-1");
  expect(header).toHaveAccessibleDescription(/^What app-1 does Needs attention/);
});

it("the address of an app is encoded", () => {
  show({ apps: [appOf(1, { owner: "o?", name: "50%#1" })] });

  expect(screen.getByRole("link", { name: /^50%#1/ })).toHaveAttribute(
    "href",
    "/apps/o%3F/50%25%231",
  );
});

it("the menu refreshes this app, once the page can do it", async () => {
  const onRefresh = vi.fn();
  show({ onRefresh });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Actions for octo/app-1" }));

  await user.click(screen.getByRole("menuitem", { name: "Refresh app" }));

  expect(onRefresh).toHaveBeenCalledExactlyOnceWith("id-1");
});

describe("the state of the sync", () => {
  const failing = appOf(1, {
    freshness: { state: "error", lastSyncedAt: NOW, errorCode: "github_error" },
  });

  it("a failing app reads Sync failed", () => {
    show({ apps: [failing] });

    expect(within(rowOf("app-1")).getByText("Sync failed")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Sync failed/ })).toBeNull();
  });

  it("Sync failed is a button as soon as it can open the sync center", async () => {
    const onShowSync = vi.fn();
    show({ apps: [failing], onShowSync });

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Sync failed for app-1, show details" }));

    expect(onShowSync).toHaveBeenCalledExactlyOnceWith("id-1");
  });

  it("a failing app that is being refreshed reads Syncing…", () => {
    show({ apps: [failing, appOf(2)], refreshingApps: new Set(["id-1"]) });

    expect(rowOf("app-1")).toHaveTextContent("Syncing…");
    expect(rowOf("app-1")).not.toHaveTextContent("Sync failed");
    expect(rowOf("app-2")).not.toHaveTextContent("Syncing…");
  });

  it.each([
    ["syncing", "Syncing…"],
    ["never", "Not synced yet"],
  ] as const)("an app in the state %s says so", (state, text) => {
    show({ apps: [appOf(1, { freshness: { state, lastSyncedAt: null, errorCode: null } })] });

    expect(rowOf("app-1")).toHaveTextContent(text);
  });
});

describe("header row", () => {
  it("names the table and its columns, and tells how it is sorted", () => {
    show({ apps: appsOf(3) });

    expect(
      screen.getByRole("table", { name: "3 apps, sorted by attention score, highest first" }),
    ).toBeVisible();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      ...["App", "Status", "Attention", "Latest release", "PRs / issues", "Open issues"],
      ...["PRs to review", "Last commit", "Links and actions"],
    ]);
    expect(screen.getByRole("columnheader", { name: "Attention" })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    expect(screen.getByRole("columnheader", { name: "App" })).not.toHaveAttribute("aria-sort");
    expect(screen.getAllByRole("rowgroup")[0]).toHaveClass("sticky");
  });

  it("has sort buttons only when something can sort", async () => {
    const onSort = vi.fn();
    const { unmount } = show();
    expect(within(headerRow()).queryAllByRole("button")).toEqual([]);
    unmount();

    show({ onSort, sort: "name" });
    expect(screen.getByRole("columnheader", { name: /App/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    const user = userEvent.setup();
    for (const name of ["App", "Attention", "Latest release", "Last commit"])
      await user.click(screen.getByRole("button", { name }));

    expect(onSort.mock.calls).toEqual([["name"], ["attention"], ["release"], ["activity"]]);
  });
});

describe("long lists", () => {
  it("up to 100 apps all have a row", () => {
    show({ apps: appsOf(100) });

    expect(indices()).toHaveLength(100);
    expect(document.querySelectorAll("tr[aria-hidden]")).toHaveLength(0);
  });

  it("a list that grows past 100 keeps its rows, and the focus in them", () => {
    const { rerender } = show({ apps: appsOf(100) });
    const link = nameLink(50);
    act(() => link.focus());

    rerender(tableOf({ apps: appsOf(101) }));

    expect(indices()).toHaveLength(101);
    expect(link).toHaveFocus();
  });

  it("the number of all apps counts, not of those that a filter leaves", async () => {
    const { rerender } = await showLong({ apps: appsOf(80), appCount: 200 });
    expect(indices()).toHaveLength(80);

    rerender(tableOf({ apps: appsOf(200) }));

    expect(indices().length).toBeLessThan(40);
  });

  it("aria-rowcount and aria-rowindex", async () => {
    await showLong({ apps: appsOf(200) });

    expect(screen.getByRole("table")).toHaveAttribute("aria-rowcount", "201");
    expect(screen.getAllByRole("row")[0]).toHaveAttribute("aria-rowindex", "1");
    expect(rowOf("app-0")).toHaveAttribute("aria-rowindex", "2");
    expect(rowOf("app-9")).toHaveAttribute("aria-rowindex", "11");
    expect(indices().length).toBeLessThan(40);
  });

  it("the focused row and 5 on each side stay mounted", async () => {
    await showLong({ apps: appsOf(200) });
    scrollTo(3_000);
    const middle = indices()[10] ?? 0;
    const link = nameLink(middle);
    act(() => link.focus());

    scrollTo(9_000);

    expect(link).toHaveFocus();
    const near = Array.from({ length: 11 }, (_, k) => middle - 5 + k);
    expect(indices().slice(6, 17)).toEqual(near);
    expect(indices()[17]).toBeGreaterThan(middle + 50);
    // Between the first rows, the kept ones, those in the window and the last ones.
    expect(document.querySelectorAll("tr[aria-hidden=true]")).toHaveLength(3);
  });

  it("the first and the last 6 rows are always there, for the focus that comes from outside", async () => {
    await showLong({ apps: appsOf(200) });
    scrollTo(5_000);

    expect(indices().slice(0, 7)).toEqual([0, 1, 2, 3, 4, 5, expect.any(Number)]);
    expect(indices()[6]).toBeGreaterThan(50);
    expect(indices().slice(-6)).toEqual([194, 195, 196, 197, 198, 199]);
    expect(new Set(indices()).size).toBe(indices().length);
  });

  it("the row of an open breakdown stays while the page scrolls", async () => {
    vi.mocked(callApi).mockResolvedValue({
      data: { score: 6, isArchived: false, lines: [] },
      meta: { requestId: "r", serverTime: NOW },
    });
    await showLong({ apps: appsOf(200) });
    scrollTo(3_000);
    const middle = indices()[12] ?? 0;
    const [score = document.body] = within(rowOf(`app-${middle}`)).getAllByRole("button", {
      name: /^Attention score/,
    });
    await userEvent.setup().click(score);
    const breakdown = await screen.findByRole("dialog", { name: "Attention score" });
    act(() => breakdown.focus());

    scrollTo(9_000);

    expect(screen.getByRole("dialog", { name: "Attention score" })).toBe(breakdown);
    expect(indices()).toContain(middle);
  });

  it("a click keeps a row too, because Safari gives a clicked button no focus", async () => {
    await showLong({ apps: appsOf(200) });
    scrollTo(3_000);
    const middle = indices()[12] ?? 0;
    fireEvent.click(rowOf(`app-${middle}`));

    scrollTo(9_000);

    expect(indices()).toContain(middle);

    // Between two rows there is nothing to keep.
    fireEvent.click(tableRows() ?? document.body);
    expect(indices()).not.toContain(middle);
  });

  it("a focused row that moves far away stays mounted, with its focus and new place", async () => {
    const apps = appsOf(200);
    const { rerender } = await showLong({ apps: [...apps] });
    scrollTo(3_000);
    const middle = indices()[12] ?? 0;
    const link = nameLink(middle);
    act(() => link.focus());

    const [moved = appOf(1)] = apps.splice(middle, 1);
    const newOrder = [...apps.slice(0, 130), moved, ...apps.slice(130)];
    rerender(tableOf({ apps: newOrder }));

    expect(link).toHaveFocus();
    expect(rowOf(`app-${middle}`)).toHaveAttribute("aria-rowindex", "132");
    expect(indices()).toEqual(indices().toSorted((a, b) => a - b));

    // An app that is gone leaves no row.
    rerender(tableOf({ apps: newOrder.filter((app) => app !== moved) }));
    expect(link).not.toBeInTheDocument();
    expect(screen.getByRole("table")).toHaveAttribute("aria-rowcount", "200");
  });

  it.each([
    [0, [0, 1, 2, 3, 4, 5]],
    [199, [194, 195, 196, 197, 198, 199]],
  ])("at an end of the list there are fewer neighbours: row %i", async (focused, near) => {
    await showLong({ apps: appsOf(200) });
    scrollTo(focused === 0 ? 0 : 20_000);
    act(() => nameLink(focused).focus());

    scrollTo(5_000);

    expect(indices()).toEqual(expect.arrayContaining(near));
  });
});

describe("TableSkeleton", () => {
  it("10 two-line skeleton rows", () => {
    renderInTheme(
      "light",
      <IntlProvider messages={MESSAGES}>
        <TableSkeleton />
      </IntlProvider>,
    );

    const [header, ...rows] = document.querySelectorAll("tr");
    expect(header).toHaveTextContent("AppStatusAttention");
    expect(rows).toHaveLength(10);
    for (const row of rows)
      expect(row.querySelector("th, td")?.querySelectorAll("[data-slot=skeleton]")).toHaveLength(2);
  });
});

describe.each(THEMES)("OverviewTable in the %s theme", (theme) => {
  it("axe finds nothing, and the focus is visible", async () => {
    const { container } = show(
      {
        apps: [
          appOf(1, { description: null, latestRelease: null, lastCommitAt: null }),
          appOf(2, { freshness: { state: "error", lastSyncedAt: NOW, errorCode: null } }),
        ],
        onSort: () => undefined,
        onShowSync: () => undefined,
      },
      theme,
    );

    await expectNoAxeViolations(container);
    expect(focusOverrides(container).filter((name) => !name.startsWith("in-[tbody]"))).toEqual([]);
  });
});
