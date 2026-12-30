import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { INBOX_STATES, INBOX_TIME, inboxItem, LONGEST_LOGIN } from "@/tests/fixtures/inbox-items";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { InboxItem, type InboxItemProps } from "./inbox-item";
import { INBOX_SKELETON_HEIGHT, InboxItemSkeleton } from "./inbox-item-skeleton";

const { common, contributor, inbox, time } = CATALOGUE;
const page = (children: ReactNode) => (
  <IntlProvider messages={{ common, contributor, inbox, time }}>
    <ServerClockProvider serverTime={INBOX_TIME}>
      <ul>{children}</ul>
    </ServerClockProvider>
  </IntlProvider>
);
const HANDLERS = { onOpen: vi.fn(), onDismiss: vi.fn(), onRestore: vi.fn() };

function show(item: InboxItemProps["item"], props: Partial<InboxItemProps> = {}) {
  renderInTheme("light", page(<InboxItem item={item} {...HANDLERS} {...props} />));
  return screen.getByRole("listitem");
}
const titleLink = (row: HTMLElement) => within(row).getAllByRole("link")[0];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(INBOX_TIME), toFake: ["Date"] });
  return () => vi.useRealTimers();
});

describe.each(THEMES)("InboxItem in the %s theme", (theme) => {
  it("all states", async () => {
    const { container } = renderInTheme(
      theme,
      page(
        Object.entries(INBOX_STATES).map(([state, item]) => (
          <InboxItem key={state} item={item} {...HANDLERS} />
        )),
      ),
    );

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(Object.keys(INBOX_STATES).length);
    Object.values(INBOX_STATES).forEach((item, index) => {
      const row = rows[index];
      if (!row) throw new Error("a row is missing");
      expect(within(row).getByText(item.title.trim())).toBeInTheDocument();
      expect(within(row).getByText(`#${item.number}`)).toBeInTheDocument();
      expect(within(row).getByText(item.app.name)).toBeInTheDocument();
      expect(within(row).getByText(item.author?.login ?? "ghost")).toBeInTheDocument();
    });
    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });
});

describe("what a row says", () => {
  it.each([
    ["issue", "Issue", "circle-dot"],
    ["pullRequest", "Pull request", "git-pull-request"],
  ] as const)("the kind of an item, as icon and as text: %s", (state, name, icon) => {
    const row = show(INBOX_STATES[state]);

    expect(within(row).getByText(name)).toHaveClass("sr-only");
    expect(row.querySelector("svg")).toHaveClass(`lucide-${icon}`);
  });

  it.each([
    [240, "waiting 10 d", "waiting 10 days"],
    [72, "waiting 3 d", "waiting 3 days"],
    [5, "waiting 5 h", "waiting 5 hours"],
  ])("the waiting time after %i hours", (waitsHours, text, name) => {
    const row = show(inboxItem({ waitsHours }));

    expect(within(row).getByText(text)).toHaveAttribute("aria-hidden", "true");
    expect(within(row).getByText(name)).toHaveClass("sr-only");
  });

  it("visible absolute date", () => {
    const row = show(inboxItem({ waitingSince: "2026-12-20T07:05:00.000Z" }));

    const date = within(row).getByText(/^20 Dec 2026, /);
    expect(date).toHaveAttribute("dateTime", "2026-12-20T07:05:00.000Z");
    expect(date).not.toHaveClass("sr-only");
    expect(date).not.toHaveClass("invisible");
    expect(date.parentElement).toHaveTextContent(/^since 20 Dec 2026, \d\d:\d\d \S+$/);
  });

  it("no date of a wrong zone before the browser knows its own", () => {
    const html = renderToString(page(<InboxItem item={inboxItem()} />));

    expect(html).toMatch(/<time[^>]*class="[^"]*\binvisible\b/);
  });

  it("the waiting time over the threshold has an icon and the colour of a warning", () => {
    const late = show(INBOX_STATES.overThreshold);

    const text = within(late).getByText("waiting 10 d");
    expect(text.parentElement).toHaveClass("text-warning-foreground");
    expect(text.parentElement?.querySelector("svg")).toHaveClass("lucide-hourglass");
  });

  it("the waiting time within the threshold is quiet", () => {
    const row = show(INBOX_STATES.issue);

    expect(row.querySelector(".lucide-hourglass")).toBeNull();
    expect(row.querySelector(".text-warning-foreground")).toBeNull();
  });

  it("marks only a first-time contributor", () => {
    expect(
      within(show(INBOX_STATES.firstTime)).getByText("First-time contributor"),
    ).toBeInTheDocument();
    document.body.replaceChildren();
    expect(
      within(show(INBOX_STATES.issue)).queryByText("First-time contributor"),
    ).not.toBeInTheDocument();
  });

  it("a deleted account is called ghost, as on GitHub, and has no picture", () => {
    const row = show(INBOX_STATES.deletedAccount);

    expect(within(row).getByText("ghost")).toBeInTheDocument();
    expect(row.querySelector("img")).toBeNull();
  });

  it("asks for a picture of twice the shown size", () => {
    expect(show(INBOX_STATES.issue).querySelector("img")).toHaveAttribute(
      "src",
      "https://avatars.githubusercontent.com/u/1001?v=4&s=40",
    );
  });

  it.each([
    ["no address", "none"],
    ["another host", "https://evil.example/u/1001"],
    ["a host that begins the same", "https://avatars.githubusercontent.com.evil.example/u/1"],
    ["no https", "http://avatars.githubusercontent.com/u/1001"],
    ["a picture inside the address", "data:image/png;base64,AAAA"],
  ])("a picture from elsewhere (%s) is not loaded: the initials show", (_from, avatarUrl) => {
    const row = show(inboxItem({ author: { login: "mira-k", avatarUrl } }));

    expect(row.querySelector("img")).toBeNull();
    expect(row.querySelector("[data-slot=avatar-fallback]")).toHaveTextContent("M");
    expect(within(row).getByText("mira-k")).toBeInTheDocument();
  });

  it("a 39-character login does not overflow", () => {
    const row = show(INBOX_STATES.longest);

    // The browser test measures it. This one keeps the classes that let the text break.
    expect(LONGEST_LOGIN).toHaveLength(39);
    const login = within(row).getByText(LONGEST_LOGIN);
    expect(login.closest(".truncate, .overflow-hidden")).toBeNull();
    expect(login).toHaveClass("wrap-anywhere");
    expect(within(row).getByText(INBOX_STATES.longest.app.name)).toHaveClass("wrap-anywhere");
  });
});

describe("foreign text", () => {
  it("is never HTML", () => {
    const row = show(INBOX_STATES.markup);

    expect(titleLink(row)).toHaveTextContent('<img src=x onerror="alert(1)"> & <b>bold</b>');
    expect(row.querySelector("b, [onerror]")).toBeNull();
  });

  it("has its own direction, which does not reach the text beside it", () => {
    const row = show(INBOX_STATES.rightToLeft);

    expect(within(row).getByText(INBOX_STATES.rightToLeft.title)).toHaveAttribute("dir", "auto");
    expect(within(row).getByText("mira-k").localName).toBe("bdi");
    expect(within(row).getByText("cli-tool").localName).toBe("bdi");
  });
});

describe("links and buttons", () => {
  it("both links lead to the address of the API, in a new tab, and say so", () => {
    const row = show(INBOX_STATES.issue);

    const links = within(row).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      INBOX_STATES.issue.url,
      INBOX_STATES.issue.url,
    ]);
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(links[0]).toHaveAccessibleName(`${INBOX_STATES.issue.title} (opens GitHub)`);
    expect(links[1]).toHaveAccessibleName("Open cli-tool #123 on GitHub");
    expect(links[1]?.querySelector("svg")).toHaveClass("lucide-external-link");
  });

  it.each([
    "https://github.com.evil.example/octo-org/cli-tool/issues/123",
    "http://github.com/octo-org/cli-tool/issues/123",
    "https://github.com@evil.example/x",
    "data:text/html,<script>alert(1)</script>",
  ])("an address that is not on GitHub is no link: %s", async (url) => {
    const row = show(inboxItem({ url }));

    expect(within(row).queryAllByRole("link")).toEqual([]);
    expect(row.querySelector("[href]")).toBeNull();
    const title = within(row).getByText(INBOX_STATES.issue.title);
    expect(title).toBeInTheDocument();
    // Nothing promises a page of GitHub that does not open.
    expect(row).not.toHaveTextContent(common.opensGithub);
    await userEvent.setup().click(title);
    expect(HANDLERS.onOpen).not.toHaveBeenCalled();
    expect(within(row).getByRole("button", { name: /^Dismiss/ })).toBeInTheDocument();
    await expectNoAxeViolations(row.parentElement ?? row);
  });

  it("has three focus stops: title, Open on GitHub, Dismiss", async () => {
    const user = userEvent.setup();
    const row = show(INBOX_STATES.issue);
    const names = [];
    for (let stop = 0; stop < 3; stop += 1) {
      await user.tab();
      names.push(document.activeElement?.getAttribute("aria-label") ?? "title");
      expect(row).toContainElement(document.activeElement as HTMLElement);
    }
    await user.tab();

    expect(names).toEqual(["title", "Open cli-tool #123 on GitHub", "Dismiss cli-tool #123"]);
    expect(document.body).toHaveFocus();
  });

  it("reports each way to open an item, also the middle button", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const [title, button] = within(show(INBOX_STATES.issue, { onOpen })).getAllByRole("link");
    if (!title || !button) throw new Error("a link is missing");

    await user.click(title);
    await user.click(button);
    button.focus();
    await user.keyboard("{Enter}");
    await user.pointer({ keys: "[MouseMiddle]", target: title });
    expect(onOpen.mock.calls).toEqual([["item-123"], ["item-123"], ["item-123"], ["item-123"]]);

    await user.pointer({ keys: "[MouseRight]", target: title });
    expect(onOpen).toHaveBeenCalledTimes(4);
  });

  it("dismisses by ID", async () => {
    const onDismiss = vi.fn();
    const row = show(INBOX_STATES.issue, { onDismiss });
    await userEvent.click(within(row).getByRole("button", { name: "Dismiss cli-tool #123" }));

    expect(onDismiss).toHaveBeenCalledExactlyOnceWith("item-123");
  });

  it("a dismissed item says so, is not urgent, and offers Restore instead", async () => {
    const onRestore = vi.fn();
    const row = show(INBOX_STATES.dismissed, { onRestore });

    expect(within(row).getByText("Dismissed")).toBeVisible();
    expect(row.querySelector(".text-warning-foreground")).toBeNull();
    expect(within(row).queryByRole("button", { name: /^Dismiss / })).toBeNull();
    await userEvent.click(within(row).getByRole("button", { name: "Restore cli-tool #48" }));
    expect(onRestore).toHaveBeenCalledExactlyOnceWith("item-48");
  });

  it.each(["issue", "dismissed"] as const)("has no dead button without a handler: %s", (state) => {
    const row = show(INBOX_STATES[state], { onDismiss: undefined, onRestore: undefined });

    expect(within(row).queryByRole("button")).toBeNull();
    expect(within(row).getAllByRole("link")).toHaveLength(2);
  });

  it("fades while it leaves, and only fades", () => {
    const row = show(INBOX_STATES.issue, { isLeaving: true });

    expect(row).toHaveClass("opacity-0", "transition-opacity");
  });

  it("passes on what a list needs: ref, class and data", () => {
    const ref = vi.fn();
    const row = show(INBOX_STATES.issue, { ref, className: "absolute", "aria-setsize": 260 });

    expect(ref).toHaveBeenCalledWith(row);
    expect(row).toHaveClass("absolute");
    expect(row).toHaveAttribute("aria-setsize", "260");
  });
});

describe("InboxItemSkeleton", () => {
  it("is silent and has the height of the constant", () => {
    const { container } = renderInTheme("light", page(<InboxItemSkeleton />));

    const row = container.querySelector("li");
    expect(row).toHaveAttribute("aria-hidden", "true");
    expect(row).toHaveTextContent("");
    expect(row).toHaveClass(
      INBOX_SKELETON_HEIGHT.narrow.className,
      INBOX_SKELETON_HEIGHT.wide.className,
    );
    expect(row?.querySelectorAll("[data-slot=skeleton]").length).toBeGreaterThan(2);
  });
});
