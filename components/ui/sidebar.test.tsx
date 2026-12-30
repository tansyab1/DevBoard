import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InboxIcon, LayoutGridIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Badge } from "./badge";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import { Sidebar, SidebarInset, SidebarLink, type SidebarProps } from "./sidebar";

const MOBILE = 320;
const RAIL = 768;
const WIDE = 1280;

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
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches(query),
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
});

// A sheet that goes away returns focus a little later, which must not happen in the next test.
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve));
});

/** Stands for the link of the router. */
const RouterLink = ({ children, ...props }: ComponentProps<"a">) => (
  <a data-router="" {...props}>
    {children}
  </a>
);

const Links = () => (
  <>
    <SidebarLink asChild isActive icon={<LayoutGridIcon />} label="Overview">
      <RouterLink href="#overview" />
    </SidebarLink>
    <SidebarLink
      href="#inbox"
      icon={<InboxIcon />}
      label="Inbox"
      badge={
        <Badge>
          <span aria-hidden="true">14</span>
          <span className="sr-only">, 14 items waiting</span>
        </Badge>
      }
    />
  </>
);

const Example = ({ children = <Links />, ...props }: Partial<SidebarProps>) => (
  <div className="flex">
    <Sidebar
      aria-label="Primary"
      expandLabel="Expand navigation"
      collapseLabel="Collapse navigation"
      closeLabel="Close navigation"
      logo={{ open: <i>Open logo</i>, rail: <i>Rail logo</i> }}
      {...props}
    >
      {children}
    </Sidebar>
    <SidebarInset>
      <main tabIndex={-1}>
        <input aria-label="Filter apps" />
      </main>
    </SidebarInset>
  </div>
);

const nav = () => screen.getByRole("navigation", { name: "Primary" });
const button = (name: string) => screen.getByRole("button", { name });
const link = (name: string | RegExp) => screen.getByRole("link", { name });
const INBOX = /^Inbox\s?, 14 items waiting$/;

describe.each(THEMES)("Sidebar in the %s theme", (theme) => {
  it("every state renders: expanded, rail, sheet and nothing", async () => {
    const user = userEvent.setup();
    const { container } = renderInTheme(theme, <Example />);
    expect(nav()).toHaveAttribute("data-state", "expanded");
    expect(button("Collapse navigation")).toHaveAttribute("aria-expanded", "true");
    expect(button("Collapse navigation")).toHaveAttribute("aria-controls", nav().id);

    await user.click(button("Collapse navigation"));
    expect(nav()).toHaveAttribute("data-state", "collapsed");
    expect(button("Expand navigation")).toHaveAttribute("aria-expanded", "false");
    expect(button("Expand navigation")).toHaveFocus();

    resize(RAIL);
    await user.click(button("Expand navigation"));
    expect(screen.getByRole("dialog", { name: "Primary" })).toBeInTheDocument();

    resize(MOBILE);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.querySelector("nav")).toBeNull();
  });

  it("the rail has names", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example defaultOpen={false} />);

    await user.tab();
    expect(button("Expand navigation")).toHaveFocus();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Expand navigation");
    await user.tab();
    expect(link("Overview")).toHaveFocus();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Overview");
    await user.tab();
    expect(link(INBOX)).toHaveFocus();
    // The rail has no room for the number, so the tooltip shows it.
    expect(screen.getByRole("tooltip")).toHaveTextContent("Inbox14, 14 items waiting");
  });

  it.each([
    ["expanded", WIDE, true],
    ["collapsed", WIDE, false],
    ["the rail", RAIL, true],
  ])("axe finds nothing and no class changes the focus style: %s", async (_, at, defaultOpen) => {
    width = at;
    const { container } = renderInTheme(theme, <Example defaultOpen={defaultOpen} />);

    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });

  it("axe finds nothing in the sheet", async () => {
    width = RAIL;
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.click(button("Expand navigation"));

    await expectNoAxeViolations(screen.getByRole("dialog"));
    expect(focusOverrides(document.body)).toEqual([]);
  });
});

describe("Sidebar", () => {
  it("marks the current page with aria-current, a bar and weight", () => {
    renderInTheme("light", <Example />);

    expect(link("Overview")).toHaveAttribute("aria-current", "page");
    expect(link(INBOX)).not.toHaveAttribute("aria-current");
    expect(link("Overview")).toHaveClass(
      "aria-[current=page]:font-semibold",
      "aria-[current=page]:before:border-sidebar-primary",
    );
  });

  it("the count is a dot in the rail, a number beside it and in the sheet, and nothing at zero", async () => {
    const user = userEvent.setup();
    const badge = () => link(INBOX).querySelector("[data-slot=sidebar-badge]") as HTMLElement;
    const { rerender } = renderInTheme("light", <Example />);
    expect(badge()).toHaveClass(
      "size-2",
      "border-sidebar-primary",
      "lg:group-data-[state=expanded]/sidebar:size-auto",
      "not-has-[>span>*]:hidden",
      // While the count loads, a dot would claim that something waits.
      "has-data-[slot=skeleton]:hidden",
    );
    expect(badge().firstElementChild).toHaveClass(
      "sr-only",
      "lg:group-data-[state=expanded]/sidebar:not-sr-only",
    );

    resize(RAIL);
    rerender(<Example />);
    await user.click(button("Expand navigation"));
    expect(badge()).not.toHaveClass("size-2");
    expect(badge().firstElementChild).not.toHaveClass("sr-only");
  });

  it("the logo is first in the sidebar and takes the same room open and closed", async () => {
    width = RAIL;
    const user = userEvent.setup();
    renderInTheme("light", <Example />);

    const logo = nav().firstElementChild;
    expect(logo).toHaveTextContent("Open logoRail logo");
    expect(logo).toHaveClass("h-8", "shrink-0");
    expect(logo?.nextElementSibling).toBe(button("Expand navigation"));

    await user.click(button("Expand navigation"));
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByText("Open logo")).toBeVisible();
    expect(sheet.queryByText("Rail logo")).toBeNull();
  });

  it("asChild gives icon, name and badge to the link of the router", () => {
    renderInTheme("light", <Example />);

    expect(link("Overview")).toHaveAttribute("data-router");
    expect(link("Overview").querySelector("svg")).toBeInTheDocument();
    expect(within(nav()).getAllByRole("listitem")).toHaveLength(2);
  });

  it("shows no tooltip while the names are visible", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);

    await user.tab();
    await user.tab();

    expect(link("Overview")).toHaveFocus();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("the first render has the stored state at every width, without a hydration error", async () => {
    for (const [at, defaultOpen] of [
      [WIDE, false],
      [WIDE, true],
      [RAIL, true],
      [MOBILE, true],
    ] as const) {
      width = at;
      const onRecoverableError = vi.fn();
      const container = document.body.appendChild(document.createElement("div"));
      container.innerHTML = renderToString(<Example defaultOpen={defaultOpen} />);
      const first = container.querySelector("nav");
      // The style sheet decides the width, so nothing moves when the script starts.
      expect(first).toHaveAttribute("data-state", defaultOpen ? "expanded" : "collapsed");
      expect(first).toHaveClass(
        "hidden",
        "md:flex",
        "w-(--shell-rail-width)",
        "lg:data-[state=expanded]:w-(--shell-sidebar-width)",
      );

      const root = await act(() =>
        Promise.resolve(
          hydrateRoot(container, <Example defaultOpen={defaultOpen} />, { onRecoverableError }),
        ),
      );

      expect(onRecoverableError).not.toHaveBeenCalled();
      act(() => root.unmount());
      container.remove();
    }
  });

  it("tells the caller the new state and stores nothing itself", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderInTheme("light", <Example onOpenChange={onOpenChange} />);

    await user.click(button("Collapse navigation"));
    await user.click(button("Expand navigation"));

    expect(onOpenChange.mock.calls).toEqual([[false], [true]]);
    expect(document.cookie).toBe("");
    expect(localStorage).toHaveLength(0);
  });

  it("the sheet closes on Esc, outside press and navigation, and focus returns", async () => {
    width = RAIL;
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderInTheme("light", <Example onOpenChange={onOpenChange} />);
    const sheet = () => screen.queryByRole("dialog", { name: "Primary" });
    const scrim = () => document.querySelector("[data-slot=sheet-overlay]") as HTMLElement;

    for (const close of [
      () => user.keyboard("{Escape}"),
      () => user.click(scrim()),
      () => user.click(button("Close navigation")),
      () => user.click(link("Overview")),
      () => user.click(link(INBOX)),
    ]) {
      await user.click(button("Expand navigation"));
      expect(within(sheet() as HTMLElement).getByRole("navigation")).toHaveAccessibleName(
        "Primary",
      );
      await close();
      expect(sheet()).toBeNull();
      await waitFor(() => expect(button("Expand navigation")).toHaveFocus());
    }
    // The rail is not a choice of the owner.
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("the sheet opens with focus on the current page, or on the first link", async () => {
    width = RAIL;
    const user = userEvent.setup();
    const { rerender } = renderInTheme("light", <Example />);
    await user.click(button("Expand navigation"));
    expect(link("Overview")).toHaveFocus();
    await user.keyboard("{Escape}");

    rerender(
      <Example>
        <SidebarLink href="#a" icon={<InboxIcon />} label="First" />
        <SidebarLink href="#b" icon={<InboxIcon />} label="Second" />
      </Example>,
    );
    await user.click(button("Expand navigation"));
    expect(link("First")).toHaveFocus();
  });

  it("an open sheet does not come back after the window was wide", async () => {
    width = RAIL;
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.click(button("Expand navigation"));

    resize(WIDE);
    expect(screen.queryByRole("dialog")).toBeNull();
    resize(RAIL);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Ctrl B and Cmd B toggle, also from a text field, and other keys do not", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.click(screen.getByRole("textbox"));
    const state = () => nav().getAttribute("data-state");

    for (const [keys, expected] of [
      ["{Control>}b{/Control}", "collapsed"],
      ["{Meta>}b{/Meta}", "expanded"],
      ["{Control>}B{/Control}", "collapsed"],
      ["b", "collapsed"],
      ["{Control>}{Shift>}b{/Shift}{/Control}", "collapsed"],
      ["{Control>}{Alt>}b{/Alt}{/Control}", "collapsed"],
      ["{Control>}k{/Control}", "collapsed"],
    ]) {
      await user.keyboard(keys as string);
      expect(state()).toBe(expected);
    }
  });

  it("Ctrl B opens and closes the sheet at the width of the rail", async () => {
    width = RAIL;
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.click(screen.getByRole("textbox"));

    await user.keyboard("{Control>}b{/Control}");
    expect(screen.getByRole("dialog", { name: "Primary" })).toBeInTheDocument();
    await user.keyboard("{Control>}b{/Control}");

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus());
  });

  it("Ctrl B does nothing under a dialog, and is left to the browser below 768 px", async () => {
    const user = userEvent.setup();
    const { unmount } = renderInTheme(
      "light",
      <>
        <Example />
        <Dialog defaultOpen>
          <DialogContent closeLabel={null}>
            <DialogTitle>Shortcuts</DialogTitle>
          </DialogContent>
        </Dialog>
      </>,
    );
    await user.keyboard("{Control>}b{/Control}");
    expect(document.querySelector("nav")).toHaveAttribute("data-state", "expanded");
    unmount();

    width = MOBILE;
    renderInTheme("light", <Example />);
    const press = new KeyboardEvent("keydown", { key: "b", ctrlKey: true, cancelable: true });
    act(() => void window.dispatchEvent(press));
    expect(press.defaultPrevented).toBe(false);
  });
});
