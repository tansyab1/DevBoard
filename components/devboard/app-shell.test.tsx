import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type ComponentType, type ReactNode, startTransition, use, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientMessages } from "@/i18n/client-messages";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { AppShell, type ShellSlots } from "./app-shell";
import { NavCount } from "./bottom-tab-bar";
import { RouteProgress } from "./route-progress";

const { usePathname } = vi.hoisted(() => ({ usePathname: vi.fn<() => string>() }));
vi.mock("next/navigation", () => ({ usePathname }));

const MOBILE = 320;
const RAIL = 768;
const WIDE = 1024;

let width: number;
let listeners: Set<() => void>;

const matches = (query: string) =>
  [...query.matchAll(/width (<|>=) (\d+)px/g)].every(([, operator, limit]) =>
    operator === "<" ? width < Number(limit) : width >= Number(limit),
  );
const resize = (to: number) =>
  act(() => {
    width = to;
    listeners.forEach((listener) => listener());
  });

beforeEach(() => {
  width = WIDE;
  listeners = new Set();
  usePathname.mockReturnValue("/");
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches(query),
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
});

// A sheet that goes away returns focus a little later, which must not happen in the next test.
afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  await new Promise((resolve) => setTimeout(resolve));
});

const EMPTY: ShellSlots = {
  commandPalette: null,
  freshness: null,
  refreshAll: null,
  themeToggle: null,
  ownerMenu: null,
  inboxBadge: null,
  staleBanner: null,
  overlays: null,
};

type ExampleProps = { slots?: Partial<ShellSlots>; isOpen?: boolean; children?: ReactNode };
const Example = ({ slots, isOpen = true, children = <h1>Page</h1> }: ExampleProps) => (
  <ClientMessages namespaces={["app", "shell"]}>
    <AppShell defaultSidebarOpen={isOpen} slots={{ ...EMPTY, ...slots }}>
      {children}
    </AppShell>
  </ClientMessages>
);
const show = (props: ExampleProps = {}) => renderInTheme("light", <Example {...props} />);

const primary = () => screen.getByRole("navigation", { name: "Primary" });
const link = (name: string | RegExp) => within(primary()).getByRole("link", { name });
const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot=${name}]`);

describe("Navigation by width", () => {
  it.each([
    [MOBILE, "bottom-tab-bar"],
    [RAIL, "sidebar"],
    [WIDE, "sidebar"],
  ])("one Primary landmark at each width: %i px", (to, name) => {
    width = to;
    show();

    expect(primary()).toHaveAttribute("data-slot", name);
    expect(
      within(primary())
        .getAllByRole("link")
        .map((item) => item.getAttribute("href")),
    ).toEqual(["/", "/inbox", "/settings"]);
  });

  it("follows a change of the width", () => {
    show();
    resize(MOBILE);
    expect(primary()).toHaveAttribute("data-slot", "bottom-tab-bar");
    resize(WIDE);
    expect(primary()).toHaveAttribute("data-slot", "sidebar");
  });

  it("the HTML of the server has both, and the style sheet shows one of them", () => {
    const html = renderToString(<Example />);
    document.body.innerHTML = html;

    expect(slot("sidebar")).toHaveClass("hidden", "md:flex");
    expect(slot("bottom-tab-bar")).toHaveClass("md:hidden");
    document.body.innerHTML = "";
  });

  it("hydrates at 320 px without a difference to the HTML of the server", async () => {
    width = MOBILE;
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(<Example />);
    const onRecoverableError = vi.fn();

    const root = await act(() => hydrateRoot(container, <Example />, { onRecoverableError }));

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(primary()).toHaveAttribute("data-slot", "bottom-tab-bar");
    act(() => root.unmount());
    container.remove();
  });

  it("the rail opens a sheet", async () => {
    width = RAIL;
    const user = userEvent.setup();
    show();

    await user.click(screen.getByRole("button", { name: "Expand navigation" }));

    const sheet = screen.getByRole("dialog", { name: "Primary" });
    expect(within(sheet).getAllByRole("link")).toHaveLength(3);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Expand navigation" })).toHaveFocus();
  });

  it("starts as the server read it, and stores a new choice", async () => {
    const setCookie = vi.spyOn(document, "cookie", "set");
    show({ isOpen: false });
    expect(primary()).toHaveAttribute("data-state", "collapsed");

    await userEvent.click(screen.getByRole("button", { name: "Expand navigation" }));

    expect(primary()).toHaveAttribute("data-state", "expanded");
    expect(setCookie).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^devboard_sidebar=open; /),
    );
  });

  it.each([MOBILE, WIDE])("marks the current page at %i px", (to) => {
    width = to;
    usePathname.mockReturnValue("/settings/appearance");
    show();

    expect(link("Settings")).toHaveAttribute("aria-current", "page");
    expect(link("Overview")).not.toHaveAttribute("aria-current");
    expect(link("Inbox")).not.toHaveAttribute("aria-current");
  });

  it("marks no page of the navigation on the page of an app, or on one with a similar name", () => {
    for (const path of ["/apps/some-owner/some-app", "/inboxes"]) {
      usePathname.mockReturnValue(path);
      const { unmount } = show();
      expect(primary().querySelector("[aria-current]")).toBeNull();
      unmount();
    }
  });
});

describe("the logo", () => {
  const logos = (area: HTMLElement) => within(area).getAllByRole("img", { name: "DevBoard" });
  const HORIZONTAL = "0 0 1117 256";
  const SYMBOL = "0 0 256 256";

  it("the open sidebar shows the horizontal logo, and the rail the symbol", async () => {
    show();
    // The style sheet shows one of them, so the first paint is right at every width.
    const [open, rail, ...others] = logos(primary());
    expect(others).toEqual([]);
    expect(open).toHaveAttribute("viewBox", HORIZONTAL);
    expect(open?.parentElement).toHaveClass(
      "hidden",
      "lg:group-data-[state=expanded]/sidebar:block",
    );
    expect(rail).toHaveAttribute("viewBox", SYMBOL);
    expect(rail?.parentElement).toHaveClass("lg:group-data-[state=expanded]/sidebar:hidden");

    resize(RAIL);
    await userEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    const inSheet = logos(screen.getByRole("dialog", { name: "Primary" }));
    expect(inSheet.map((item) => item.getAttribute("viewBox"))).toEqual([HORIZONTAL]);
  });

  it("the logo is not a link and not in the tab order", async () => {
    const user = userEvent.setup();
    show();

    for (const item of logos(primary())) {
      expect(item.closest("a, button, [tabindex]")).toBeNull();
      expect(item.querySelector("a, button, [tabindex]")).toBeNull();
    }
    await user.tab();
    await user.tab();
    // The first stop after the skip link.
    expect(screen.getByRole("button", { name: "Collapse navigation" })).toHaveFocus();
  });
});

describe("the count of the inbox", () => {
  it.each([MOBILE, WIDE])("the inbox badge has a text at %i px", (to) => {
    width = to;
    show({ slots: { inboxBadge: <NavCount count={14} /> } });

    expect(link("Inbox, 14 items waiting")).toHaveTextContent("14");
  });

  it("says one item, and shortens a high number only for the eye", () => {
    width = MOBILE;
    const { rerender } = show({ slots: { inboxBadge: <NavCount count={1} /> } });
    expect(link("Inbox, 1 item waiting")).toBeVisible();

    rerender(<Example slots={{ inboxBadge: <NavCount count={99} /> }} />);
    expect(screen.getByText("99")).toBeVisible();
    rerender(<Example slots={{ inboxBadge: <NavCount count={100} /> }} />);
    expect(screen.getByText("99+")).toHaveAttribute("aria-hidden", "true");
    expect(link("Inbox, 100 items waiting")).toBeVisible();
  });

  it("shows nothing at 0", () => {
    width = MOBILE;
    show({ slots: { inboxBadge: <NavCount count={0} /> } });

    expect(link("Inbox")).toHaveTextContent(/^Inbox$/);
    expect(slot("badge")).toBeNull();
  });
});

describe("the top bar", () => {
  const bar = () => within(screen.getByRole("banner"));

  it.each([
    ["/", "Overview"],
    ["/inbox", "Inbox"],
    ["/settings", "Settings"],
    ["/settings/sync", "Settings"],
  ])("names the page %s", (path, title) => {
    usePathname.mockReturnValue(path);
    show();

    expect(bar().getByText(title)).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
  });

  it.each(["", "/releases"])("shows the way to an app (%j)", (tab) => {
    usePathname.mockReturnValue(`/apps/some-owner/some-app${tab}`);
    show();

    const crumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(crumbs.getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/");
    const current = screen.getByRole("banner").querySelector("[aria-current=page]");
    expect(current).toHaveTextContent(/^some-owner\/some-app$/);
  });

  it("shows no name for an unknown address", () => {
    usePathname.mockReturnValue("/something");
    show();

    expect(screen.getByRole("banner")).toHaveTextContent(/^$/);
  });

  it("keeps only the search and the freshness below 768 px", () => {
    show({
      slots: {
        commandPalette: <button>Search</button>,
        freshness: <button>Fresh</button>,
        refreshAll: <button>Refresh all</button>,
        themeToggle: <button>Theme</button>,
        ownerMenu: <button>Account</button>,
      },
    });

    const names = bar()
      .getAllByRole("button")
      .map((item) => item.textContent);
    expect(names).toEqual(["Search", "Fresh", "Refresh all", "Theme", "Account"]);
    const narrow = names.filter(
      (name) =>
        !bar()
          .getByText(name ?? "")
          .closest(".max-md\\:hidden"),
    );
    expect(narrow).toEqual(["Search", "Fresh"]);
  });
});

describe("the way to the content", () => {
  it("the skip link is the first stop and moves focus to main", async () => {
    const user = userEvent.setup();
    show();

    await user.tab();
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(screen.getByRole("main")).toHaveFocus();
  });

  it("the banner stands in main, before the page", () => {
    show({ slots: { staleBanner: <p>Old data</p> } });

    expect(screen.getByRole("main")).toHaveTextContent(/^Old dataPage$/);
  });

  it("the sheets and dialogs of the slots stand outside main", () => {
    show({ slots: { overlays: <p>Sheet</p> } });

    expect(screen.getByText("Sheet")).toBeVisible();
    expect(screen.getByRole("main")).not.toHaveTextContent("Sheet");
  });

  const goTo = (path: string, rerender: (ui: ReactNode) => void, children: ReactNode) => {
    usePathname.mockReturnValue(path);
    rerender(<Example>{children}</Example>);
  };

  it("a new page gets the focus, and the first one does not", () => {
    const { rerender } = show();
    expect(document.body).toHaveFocus();
    link("Inbox").focus();

    goTo("/inbox", rerender, <h1>Inbox</h1>);

    expect(screen.getByRole("main")).toHaveFocus();
  });

  it("focus stays where the page has put it, for example on its heading or on a tab", () => {
    const Heading = () => (
      <h1 tabIndex={-1} ref={(item) => item?.focus()}>
        Page not found
      </h1>
    );
    const { rerender } = show();
    link("Inbox").focus();

    goTo("/inbox", rerender, <Heading />);

    expect(screen.getByRole("heading")).toHaveFocus();
  });

  it("focus stays on the button of the sheet, to which the sheet returns it", () => {
    width = RAIL;
    const { rerender } = show();
    const toggle = screen.getByRole("button", { name: "Expand navigation" });
    toggle.focus();

    goTo("/inbox", rerender, <h1>Inbox</h1>);

    expect(toggle).toHaveFocus();
  });
});

describe("S1 has no shell", () => {
  it.each(["/onboarding", "/onboarding/"])("%s shows the page alone", (path) => {
    usePathname.mockReturnValue(path);
    show({
      slots: { staleBanner: <p>Old data</p>, overlays: <p>Sheet</p> },
      children: <main>Set up</main>,
    });

    expect(screen.getByRole("main")).toHaveTextContent("Set up");
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByText(/Old data|Sheet/)).toBeNull();
    // The style sheet looks for it, to reserve room for the bars.
    expect(slot("app-shell")).toBeNull();
  });
});

describe("RouteProgress", () => {
  const bar = () => slot("route-progress");
  const wait = (time: number) => {
    act(() => {
      vi.advanceTimersByTime(time);
    });
  };

  it("route progress appears after 300 ms", () => {
    vi.useFakeTimers();
    renderInTheme("light", <RouteProgress active />);

    wait(299);
    expect(bar()).toBeNull();
    wait(1);
    expect(bar()).toHaveAttribute("data-state", "running");
    expect(bar()).toHaveAttribute("aria-hidden", "true");
  });

  it("never appears for a short change", () => {
    vi.useFakeTimers();
    const { rerender } = renderInTheme("light", <RouteProgress active />);
    wait(250);
    rerender(<RouteProgress active={false} />);

    wait(5000);
    expect(bar()).toBeNull();
  });

  it("fades out at the end", () => {
    vi.useFakeTimers();
    const { rerender } = renderInTheme("light", <RouteProgress active />);
    wait(300);
    rerender(<RouteProgress active={false} />);

    expect(bar()).toHaveAttribute("data-state", "completing");
    wait(150);
    expect(bar()).toBeNull();
  });

  it("runs from the press of a link until its page is there, and main is busy", async () => {
    vi.useFakeTimers();
    let arrive = () => {};
    const page = new Promise<string>((resolve) => {
      arrive = () => resolve("New page");
    });
    const Page = ({ text }: { text: string | Promise<string> }) =>
      typeof text === "string" ? text : use(text);
    // Like the link of Next.js: it cancels the event and changes the page in a transition.
    const Router = () => {
      const [text, setText] = useState<string | Promise<string>>("Old page");
      return (
        <>
          <a
            href="/next"
            onClick={(event) => {
              event.preventDefault();
              startTransition(() => setText(page));
            }}
          >
            Next
          </a>
          <Page text={text} />
        </>
      );
    };
    show({ children: <Router /> });
    const main = screen.getByRole("main");

    // A page that is still on its way needs an awaited `act`.
    await act(() => Promise.resolve(fireEvent.click(screen.getByRole("link", { name: "Next" }))));
    expect(main).toHaveAttribute("aria-busy", "true");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(bar()).toHaveAttribute("data-state", "running");
    expect(main).toHaveTextContent("Old page");

    await act(async () => {
      arrive();
      await page;
    });
    expect(main).toHaveTextContent("New page");
    expect(main).not.toHaveAttribute("aria-busy");
    wait(150);
    expect(bar()).toBeNull();
  });

  it("a slow change behind a button is no change of the page", async () => {
    vi.useFakeTimers();
    const never = new Promise<string>(() => {});
    const Text = ({ text }: { text: string | Promise<string> }) =>
      typeof text === "string" ? text : use(text);
    const Slow = () => {
      const [text, setText] = useState<string | Promise<string>>("Old");
      return (
        <button onClick={() => startTransition(() => setText(never))}>
          <Text text={text} />
        </button>
      );
    };
    show({ children: <Slow /> });

    await act(() => Promise.resolve(fireEvent.click(screen.getByRole("button", { name: "Old" }))));
    await act(() => vi.advanceTimersByTimeAsync(300));

    expect(screen.getByRole("main")).not.toHaveAttribute("aria-busy");
    expect(bar()).toBeNull();
  });

  it("a press that changes no page starts nothing", () => {
    vi.useFakeTimers();
    show({
      children: (
        <>
          <button>Dismiss</button>
          <a href="#part">Part</a>
        </>
      ),
    });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    fireEvent.click(screen.getByRole("link", { name: "Part" }));
    expect(screen.getByRole("main")).not.toHaveAttribute("aria-busy");
    wait(300);
    expect(bar()).toBeNull();
  });
});

describe("accessibility", () => {
  it.each(THEMES.flatMap((theme) => [MOBILE, RAIL, WIDE].map((to) => [theme, to] as const)))(
    "axe finds nothing in the %s theme at %i px",
    async (theme, to) => {
      width = to;
      usePathname.mockReturnValue("/apps/some-owner/some-app");
      const slots = { inboxBadge: <NavCount count={14} /> };
      const { container } = renderInTheme(theme, <Example slots={slots} />);

      await expectNoAxeViolations(container);
    },
  );
});

const ROOT = join(import.meta.dirname, "../..");
/** From the list of `pnpm stubs:check`. */
const slotFiles = [
  ...readFileSync(join(ROOT, "tools/stubs/stubs.json"), "utf8").matchAll(
    /"(app\/\(owner\)\/_slots\/[\w-]+\.tsx)"/g,
  ),
].map(([, file]) => join(ROOT, file ?? ""));

describe("the slots of the shell", () => {
  it("are the ten of specs/tasks.md", () => {
    expect(slotFiles.map((file) => file.replace(/.*\/|\.tsx$/g, "")).toSorted()).toEqual([
      "command-palette",
      "freshness",
      "inbox-badge",
      "owner-menu",
      "refresh-action",
      "refresh-all",
      "shortcuts",
      "stale-banner",
      "sync-center",
      "theme-toggle",
    ]);
    expect(slotFiles.filter((file) => !existsSync(file))).toEqual([]);
  });

  it("each slot renders nothing until its task fills it", async () => {
    for (const file of slotFiles) {
      if (!readFileSync(file, "utf8").includes("@stub")) continue;
      const parts = (await import(/* @vite-ignore */ file)) as Record<string, ComponentType>;
      expect(Object.keys(parts)).toHaveLength(1);
      for (const Part of Object.values(parts)) expect(renderToStaticMarkup(<Part />)).toBe("");
    }
  });
});
