import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { lazy, type ReactNode, useSyncExternalStore } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { AppTabs, PanelSkeleton, Part, PartFailed } from "./tabs";

const address = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = {
    path: "",
    pushed: [] as unknown[][],
    refresh: vi.fn(),
    /** While it is set, a new page does not come. */
    gate: undefined as Promise<void> | undefined,
    go: (path: string) => {
      state.path = path;
      listeners.forEach((listener) => listener());
    },
    listen: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return state;
});
vi.mock("next/navigation", async (importOriginal) => {
  const { startTransition } = await import("react");
  return {
    ...(await importOriginal<object>()),
    usePathname: () => useSyncExternalStore(address.listen, () => address.path),
    useRouter: () => ({
      refresh: address.refresh,
      push: (path: string, options: unknown) => {
        address.pushed.push([path, options]);
        const { gate } = address;
        if (!gate) return address.go(path);
        startTransition(async () => {
          await gate;
          address.go(path);
        });
      },
    }),
  };
});

const { appDetail, common } = CATALOGUE;
const APP = "/apps/octo-labs/trail%2Dnotes";
const tab = (name: string) => screen.getByRole("tab", { name });
const panel = () => screen.getByRole("tabpanel");

const inPage = (children: ReactNode) => (
  <IntlProvider messages={{ appDetail, common }}>
    <main>{children}</main>
  </IntlProvider>
);
/** What the router puts into the layout. */
function Page({ pages }: { pages?: Record<string, ReactNode> }) {
  const path = useSyncExternalStore(address.listen, () => address.path);
  const name = path.split("/")[4] ?? "overview";
  return <AppTabs>{pages?.[name] ?? <p>{`the ${name} page`}</p>}</AppTabs>;
}
const show = (path = APP, pages?: Record<string, ReactNode>) => {
  address.path = path;
  return render(inPage(<Page pages={pages} />));
};

beforeEach(() => {
  Object.assign(address, { path: "", pushed: [], gate: undefined });
  address.refresh.mockReset();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

describe("the tabs of an app (R-017)", () => {
  it("arrow keys change URL and panel, focus stays", async () => {
    show();
    const user = userEvent.setup();
    act(() => tab("Overview").focus());

    await user.keyboard("{ArrowRight}");

    expect(address.path).toBe(`${APP}/releases`);
    expect(tab("Releases")).toHaveFocus();
    expect(tab("Releases")).toHaveAttribute("aria-selected", "true");
    expect(panel()).toHaveTextContent("the releases page");
    expect(panel()).toHaveAccessibleName("Releases");

    await user.keyboard("{ArrowLeft}");
    expect(address.path).toBe(APP);
    expect(panel()).toHaveTextContent("the overview page");

    await user.keyboard("{ArrowLeft}");
    expect(address.path).toBe(`${APP}/trends`);
    expect(tab("Trends")).toHaveFocus();
  });

  it("Home and End lead to the first and the last tab, and Tab into the panel", async () => {
    show(`${APP}/community`);
    const user = userEvent.setup();
    await user.tab();
    expect(tab("Community")).toHaveFocus();

    await user.keyboard("{End}");
    expect(address.path).toBe(`${APP}/trends`);
    await user.keyboard("{Home}");
    expect(address.path).toBe(APP);
    expect(tab("Overview")).toHaveFocus();

    await user.tab();
    expect(panel()).toHaveFocus();
  });

  it.each([
    ["", "Overview"],
    ["/releases", "Releases"],
    ["/community", "Community"],
    ["/trends", "Trends"],
  ])("a reload keeps the tab: %s", (path, name) => {
    show(APP + path);
    expect(screen.getAllByRole("tab", { selected: true })).toEqual([tab(name)]);
    expect(screen.getAllByRole("tab").map(({ textContent }) => textContent)).toEqual(
      Object.values(appDetail.tabs).slice(1),
    );
    expect(address.pushed).toEqual([]);
  });

  it("each tab is a step for Back, and the page does not jump to its top", async () => {
    show();
    const user = userEvent.setup();
    await user.click(tab("Community"));
    await user.click(tab("Community"));
    expect(address.pushed).toEqual([[`${APP}/community`, { scroll: false }]]);

    act(() => address.go(APP));
    expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  });

  it("each tab is a link to its own address", () => {
    show(`${APP}/releases`);
    expect(screen.getAllByRole("tab").map((each) => each.getAttribute("href"))).toEqual([
      APP,
      `${APP}/releases`,
      `${APP}/community`,
      `${APP}/trends`,
    ]);
    for (const each of screen.getAllByRole("tab")) expect(each.tagName).toBe("A");
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
    ["Shift", { shiftKey: true }],
    ["Alt", { altKey: true }],
    ["the middle button", { button: 1 }],
  ])("a click with %s is left to the browser, and this page stays", (_name, values) => {
    show();
    const trends = tab("Trends");
    const event = { bubbles: true, cancelable: true, ...values };
    fireEvent(trends, new MouseEvent("mousedown", event));
    const isLeft: boolean[] = [];
    // The last one to hear of it. Here it also keeps jsdom from trying to open a page.
    const last = (click: Event) => {
      isLeft.push(!click.defaultPrevented);
      click.preventDefault();
    };
    const type = "button" in values ? "auxclick" : "click";
    window.addEventListener(type, last, { once: true });
    fireEvent(trends, new MouseEvent(type, event));

    expect(isLeft).toEqual([true]);
    expect(address.pushed).toEqual([]);
    expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
    expect(trends).not.toHaveFocus();
  });

  it("a click of a screen reader, without a press before it, opens the tab once", () => {
    show();
    const isDefault = fireEvent.click(tab("Trends"));
    expect(isDefault).toBe(false);
    expect(address.pushed).toEqual([[`${APP}/trends`, { scroll: false }]]);
    expect(tab("Trends")).toHaveFocus();
  });

  it("Enter and Space on the open tab do nothing, and Space does not scroll", async () => {
    show();
    act(() => tab("Overview").focus());
    expect(fireEvent.keyDown(tab("Overview"), { key: " " })).toBe(false);
    await userEvent.keyboard("{Enter}");
    expect(address.pushed).toEqual([]);
  });

  it("shows the new tab and its placeholder at once, and not the old panel", async () => {
    const gate = Promise.withResolvers<void>();
    address.gate = gate.promise;
    show();
    await userEvent.click(tab("Trends"));

    expect(tab("Trends")).toHaveAttribute("aria-selected", "true");
    expect(panel()).toHaveAttribute("aria-busy", "true");
    expect(panel()).not.toHaveTextContent("page");
    expect(panel().querySelectorAll("[data-variant=chart]")).toHaveLength(4);

    await act(() => Promise.resolve(gate.resolve()));
    expect(panel()).toHaveTextContent("the trends page");
    expect(panel()).not.toHaveAttribute("aria-busy", "true");
  });

  it("the last key counts when the keys are faster than the pages", async () => {
    const gate = Promise.withResolvers<void>();
    address.gate = gate.promise;
    show();
    const user = userEvent.setup();
    act(() => tab("Overview").focus());
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowLeft}");
    expect(address.pushed.map(([path]) => path)).toEqual(
      ["releases", "community", "trends", "community"].map((name) => `${APP}/${name}`),
    );
    await act(() => Promise.resolve(gate.resolve()));
    expect(tab("Community")).toHaveAttribute("aria-selected", "true");
  });

  it("every tab names a panel that exists, without axe violations", async () => {
    const { container } = show(`${APP}/releases`);
    expect(screen.getByRole("tablist", { name: "App sections" })).toBeVisible();
    for (const each of screen.getAllByRole("tab"))
      expect(document.getElementById(each.getAttribute("aria-controls") ?? "")).not.toBeNull();
    await expectNoAxeViolations(container);
  });

  it("there is a placeholder for each panel, which says that it loads", () => {
    for (const name of ["overview", "releases", "community", "trends"] as const) {
      const { container, unmount } = render(<PanelSkeleton tab={name} />);
      expect(container.querySelector("[data-slot=skeleton]")).not.toBeNull();
      unmount();
    }
  });
});

const failing = () => {
  const Broken = lazy(() => Promise.reject(new Error("secret of octo-labs")));
  return (
    <Part failure="Couldn't load releases." fallback={<p>placeholder</p>}>
      <Broken />
    </Part>
  );
};

describe("a part that cannot be shown (R-017)", () => {
  it("one failed panel leaves the others", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    show(`${APP}/releases`, { releases: failing() });
    expect(await screen.findByText("Couldn't load releases.")).toBeVisible();
    expect(panel()).not.toHaveTextContent("secret");
    expect(within(panel()).getByRole("button", { name: "Retry" })).toBeVisible();

    await userEvent.click(tab("Community"));
    expect(panel()).toHaveTextContent("the community page");
  });

  it("one failed part leaves the rest of its panel", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const other = (
      <Part failure="no" fallback={null}>
        <p>the other part</p>
      </Part>
    );
    show(APP, { overview: [<div key="a">{failing()}</div>, <div key="b">{other}</div>] });
    expect(await screen.findByText("Couldn't load releases.")).toBeVisible();
    expect(screen.getByText("the other part")).toBeVisible();
  });

  it("shows its placeholder, with aria-busy, until it is there", async () => {
    const ready = Promise.withResolvers<{ default: () => ReactNode }>();
    const Slow = lazy(() => ready.promise);
    render(
      inPage(
        <Part failure="no" fallback={<p>placeholder</p>}>
          <Slow />
        </Part>,
      ),
    );
    expect(screen.getByText("placeholder").closest("[aria-busy=true]")).not.toBeNull();
    await act(() => Promise.resolve(ready.resolve({ default: () => <p>there</p> })));
    expect(screen.getByText("there").closest("[aria-busy=true]")).toBeNull();
  });

  it("Retry reads the page again, and the focus goes to the panel when the button is gone", async () => {
    const fixed = <p>the releases</p>;
    const failed = <PartFailed failure="Couldn't load releases." />;
    const { rerender } = show(`${APP}/releases`, { releases: failed });
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(address.refresh).toHaveBeenCalledOnce();

    rerender(inPage(<Page pages={{ releases: fixed }} />));
    expect(panel()).toHaveTextContent("the releases");
    expect(panel()).toHaveFocus();
  });

  it("without Retry, the focus stays where it is when the failure is gone", () => {
    const failed = <PartFailed failure="Couldn't load releases." />;
    for (const isOnTab of [true, false]) {
      const { rerender, unmount } = show(`${APP}/releases`, { releases: failed });
      if (isOnTab) act(() => tab("Releases").focus());
      const focused = document.activeElement;
      rerender(inPage(<Page pages={{ releases: <p>the releases</p> }} />));
      expect(focused).toHaveFocus();
      unmount();
    }
  });
});
