import { fireEvent, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import type { AppCommunity, CommunityItem, Person } from "../application/community";
import { CommunitySections } from "./community";

const NOW = "2026-12-23T06:00:00.000Z";
const HOUR = 3_600_000;
const { appDetail, common, contributor, sync, time } = CATALOGUE;
const page = (children: ReactNode) => (
  <IntlProvider messages={{ appDetail, common, contributor, sync, time }}>
    <ServerClockProvider serverTime={NOW}>
      <h1>trail-notes</h1>
      {children}
    </ServerClockProvider>
  </IntlProvider>
);

const PERSON: Person = {
  login: "mai-nguyen",
  avatarUrl: "https://avatars.githubusercontent.com/u/7?v=4",
};
const item = (values: Partial<CommunityItem> = {}): CommunityItem => {
  const { kind = "issue", number = 12 } = values;
  return {
    kind,
    number,
    title: `Item ${number}`,
    state: "open",
    openedAt: new Date(Date.parse(NOW) - 5 * HOUR),
    author: PERSON,
    isFirstTimeContributor: false,
    url: `https://github.com/octo-labs/trail-notes/${kind === "issue" ? "issues" : "pull"}/${number}`,
    ...values,
  };
};
const NOTHING: AppCommunity = {
  isSynced: true,
  openIssues: 0,
  openPullRequests: 0,
  contributors: 0,
  issues: [],
  pullRequests: [],
  topContributors: [],
};
interface ShowOptions {
  theme?: (typeof THEMES)[number];
  hasMoreContributors?: boolean;
}
const show = (
  values: Partial<AppCommunity> = {},
  { theme = "light", hasMoreContributors = false }: ShowOptions = {},
) =>
  renderInTheme(
    theme,
    page(
      <CommunitySections
        community={{ ...NOTHING, ...values }}
        hasMoreContributors={hasMoreContributors}
      />,
    ),
  );

/** The number under a label. */
const stat = (label: string) =>
  screen.getAllByRole("term").find(({ textContent }) => textContent === label)?.nextElementSibling;
const list = (name: string) => screen.getByRole("list", { name });
const rowsOf = (name: string) => within(list(name)).getAllByRole("listitem");
const onlyRow = (values: Partial<CommunityItem>) => {
  show({ issues: [item(values)] });
  const [row] = rowsOf("Recent issues");
  if (!row) throw new Error("The row is missing.");
  return row;
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  return () => vi.useRealTimers();
});

const FULL: AppCommunity = {
  isSynced: true,
  openIssues: 7,
  openPullRequests: 3,
  contributors: 23,
  issues: Array.from({ length: 10 }, (_, index) =>
    item({ number: 40 - index, state: index < 7 ? "open" : "closed" }),
  ),
  pullRequests: Array.from({ length: 10 }, (_, index) =>
    item({ kind: "pull_request", number: 60 - index, state: index < 3 ? "open" : "merged" }),
  ),
  topContributors: Array.from({ length: 10 }, (_, index) => ({
    login: `person-${index}`,
    avatarUrl: PERSON.avatarUrl,
    contributions: 1_240 - index,
  })),
};

describe("the community of an app (R-024)", () => {
  it("7, 3 and 23", () => {
    show(FULL);
    expect(stat("Open issues")).toHaveTextContent(/^7$/);
    expect(stat("Open PRs")).toHaveTextContent(/^3$/);
    expect(stat("Contributors")).toHaveTextContent(/^23$/);
  });

  it("a large number has a separator, and 500 is a number that was counted", () => {
    show({ ...FULL, openIssues: 1_240, contributors: 500 });
    expect(stat("Open issues")).toHaveTextContent(/^1,240$/);
    expect(stat("Contributors")).toHaveTextContent(/^500$/);
  });

  it("500+", () => {
    show({ ...FULL, contributors: 501 }, { hasMoreContributors: true });
    expect(stat("Contributors")).toHaveTextContent(/^500\+$/);
    expect(document.body).not.toHaveTextContent("501");
  });

  it("a number that nobody has read yet is not there, and never 0", () => {
    show({ ...FULL, contributors: null, topContributors: [] });
    expect(stat("Open issues")).toHaveTextContent("7");
    expect(screen.queryByText("Contributors")).not.toBeInTheDocument();
    expect(screen.queryByText("No contributors yet.")).not.toBeInTheDocument();
  });

  it("10 each with state and dates", () => {
    show(FULL);
    for (const [name, address, state] of [
      ["Recent issues", "issues/40", "Closed"],
      ["Recent pull requests", "pull/60", "Merged"],
    ] as const) {
      const rows = rowsOf(name);
      expect(rows).toHaveLength(10);
      expect(within(rows[0] as HTMLElement).getByRole("link")).toHaveAttribute(
        "href",
        `https://github.com/octo-labs/trail-notes/${address}`,
      );
      expect(within(rows[0] as HTMLElement).getByText("Open")).toBeVisible();
      expect(within(rows[9] as HTMLElement).getByText(state)).toBeVisible();
      for (const row of rows) {
        expect(row).toHaveTextContent(/opened 5 h ago · 23 Dec 2026, \d\d:\d\d \S+/);
        expect(within(row).getByText(/^23 Dec 2026/)).toHaveAttribute(
          "dateTime",
          "2026-12-23T01:00:00.000Z",
        );
        expect(within(row).getByText("mai-nguyen")).toBeVisible();
      }
    }
  });

  it("no date of a wrong zone before the browser knows its own", () => {
    const html = renderToString(
      page(<CommunitySections community={FULL} hasMoreContributors={false} />),
    );
    expect(html.match(/<time[^>]*class="[^"]*\binvisible\b/g)).toHaveLength(20);
  });

  it("the headings are in order", () => {
    show(FULL);
    expect(
      screen.getAllByRole("heading").map(({ tagName, textContent }) => [tagName, textContent]),
    ).toEqual([
      ["H1", "trail-notes"],
      ["H2", "Community"],
      ["H3", "Recent issues"],
      ["H3", "Recent pull requests"],
      ["H2", "Contributors"],
    ]);
  });

  it("the top contributors with login and number, in the order of the ranking", () => {
    show({
      ...FULL,
      topContributors: [
        { ...PERSON, login: "zoe", contributions: 1_240 },
        { ...PERSON, login: "adam", contributions: 1 },
      ],
    });
    expect(rowsOf("Contributors").map(({ textContent }) => textContent)).toEqual([
      expect.stringMatching(/zoe.*1,240 contributions$/),
      expect.stringMatching(/adam.*1 contribution$/),
    ]);
  });
});

it("two accounts with one login, of which the first has been renamed, both show", () => {
  const error = vi.spyOn(console, "error");
  const person = { ...PERSON, contributions: 5 };
  show({ ...FULL, topContributors: [person, person] });
  expect(rowsOf("Contributors")).toHaveLength(2);
  expect(error).not.toHaveBeenCalled();
});

describe("what one item says", () => {
  it.each([
    ["issue", "circle-dot"],
    ["pull_request", "git-pull-request"],
  ] as const)("the kind, as an icon: %s", (kind, icon) => {
    show({ [kind === "issue" ? "issues" : "pullRequests"]: [item({ kind })] });
    expect(screen.getByRole("link").closest("li")?.querySelector("svg")).toHaveClass(
      `lucide-${icon}`,
    );
  });

  it("the link opens GitHub in a new tab, and says so", () => {
    const link = within(onlyRow({ title: "Maps are gone" })).getByRole("link", {
      name: "Maps are gone #12 (opens GitHub)",
    });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it.each([
    "javascript:alert(1)",
    "http://github.com/octo-labs/trail-notes/issues/12",
    "https://github.com.example/octo-labs/trail-notes/issues/12",
    "https://somebody@github.com/octo-labs/trail-notes/issues/12",
    "",
  ])("an address that is not on GitHub is no link: %s", (url) => {
    const row = onlyRow({ url });
    expect(within(row).queryByRole("link")).not.toBeInTheDocument();
    expect(row).toHaveTextContent("Item 12");
    expect(row).not.toHaveTextContent("opens GitHub");
  });

  it("Unknown author", () => {
    const row = onlyRow({ author: null });
    expect(within(row).getByText("Unknown author")).toBeVisible();
    expect(row.querySelector("img")).toBeNull();
    // A person without initials, and not the "U" of "Unknown".
    expect(row.querySelector("[data-slot=avatar-fallback] svg")).toBeInTheDocument();
  });

  it("a first-time contributor has the badge, and nobody else", () => {
    show({
      issues: [item({ number: 1, isFirstTimeContributor: true }), item({ number: 2 })],
    });
    const [first, second] = rowsOf("Recent issues");
    expect(first).toHaveTextContent("First-time contributor");
    expect(second).not.toHaveTextContent("First-time contributor");
  });

  it("foreign text keeps its direction to itself and can break", () => {
    const title = "\u202Eשלום <b>x</b>\u200B";
    const row = onlyRow({ title, author: { ...PERSON, login: "\u202Eevil" } });
    for (const text of [title, "\u202Eevil"]) {
      const element = [...row.querySelectorAll("bdi")].find((each) => each.textContent === text);
      expect(element).toHaveClass("wrap-anywhere");
    }
    expect(row.querySelector("b")).toBeNull();
  });

  it("a title that nobody can see still has a link with a name", () => {
    const link = within(onlyRow({ title: "\u200B\u2060" })).getByRole("link");
    expect(within(link).getByText("#12")).toBeVisible();
  });
});

describe("avatars", () => {
  it("load from the host of GitHub in twice their size, without a name of their own", () => {
    show(FULL);
    const issue = rowsOf("Recent issues")[0]?.querySelector("img");
    const person = rowsOf("Contributors")[0]?.querySelector("img");
    expect(issue).toHaveAttribute("src", "https://avatars.githubusercontent.com/u/7?v=4&s=40");
    expect(person).toHaveAttribute("src", "https://avatars.githubusercontent.com/u/7?v=4&s=64");
    for (const image of [issue, person]) {
      expect(image).toHaveAttribute("alt", "");
      expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
    }
  });

  it("blocked avatars", () => {
    show({ ...FULL, issues: [item()] });
    for (const [name, initials] of [
      ["Recent issues", "M"],
      ["Contributors", "P0"],
    ] as const) {
      const row = rowsOf(name)[0] as HTMLElement;
      const avatar = row.querySelector("[data-slot=avatar]") as HTMLElement;
      const size = avatar.className;
      fireEvent.error(avatar.querySelector("img") as HTMLElement);
      expect(avatar.querySelector("img")).toBeNull();
      expect(avatar).toHaveTextContent(initials);
      expect(avatar.className).toBe(size);
    }
  });

  it("an address on another host is never asked", () => {
    show({ issues: [item({ author: { login: "eve", avatarUrl: "https://eve.example/a.png" } })] });
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("nothing to show", () => {
  it("nothing there", () => {
    show();
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
      /^No open issues or pull requests$/,
    );
    expect(
      screen.getByText("New issues and pull requests appear here after the next sync."),
    ).toBeVisible();
    expect(stat("Open issues")).toHaveTextContent(/^0$/);
    expect(stat("Open PRs")).toHaveTextContent(/^0$/);
    expect(stat("Contributors")).toHaveTextContent(/^0$/);
    expect(screen.getByText("No contributors yet.")).toBeVisible();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  // Those that were closed before the import are never read, so GitHub can have some that are not here.
  it.each([
    ["issues", "Recent issues", "Recent pull requests"],
    ["pullRequests", "Recent pull requests", "Recent issues"],
  ] as const)("only %s: the other list is left out with its heading", (kind, name, other) => {
    show({ [kind]: [item({ state: "closed" })] });
    expect(rowsOf(name)).toHaveLength(1);
    expect(screen.getAllByRole("list")).toHaveLength(1);
    expect(screen.queryByText(other)).not.toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(1);
    expect(document.body).not.toHaveTextContent(/No (open )?(issues|pull)/);
  });

  it.each([
    ["issues that are counted but not stored", { openIssues: 4 }],
    ["issues that nobody has counted yet", { openIssues: null }],
    ["pull requests that are counted but not stored", { openPullRequests: 2 }],
  ])("open %s are never called none", (_name, counts) => {
    show(counts);
    expect(document.body).not.toHaveTextContent(/No (open )?(issues|pull)/);
    expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
  });

  it("an app that was never synced claims no number, no empty list and no next sync", () => {
    show({ isSynced: false, openIssues: null, contributors: null });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Community");
    expect(screen.getByText("Not synced yet")).toBeVisible();
    // Its first sync can have failed for good, for example without access.
    expect(document.body).not.toHaveTextContent("next sync");
    expect(screen.queryByRole("term")).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/\bNo\b/);
  });
});

describe.each(THEMES)("in the %s theme", (theme) => {
  it.each([
    ["with everything", FULL],
    ["with nothing", NOTHING],
    ["not synced", { ...NOTHING, isSynced: false }],
  ])("no axe finding: %s", async (_name, community) => {
    const { container } = show(community, { theme });
    await expectNoAxeViolations(container);
  });
});
