import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, test, vi } from "vitest";
import { StatusBadge } from "@/components/devboard/status-badge";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { renderInTheme } from "@/tests/helpers/theme";
import { appOf, hoursAgo } from "../overview-table/apps.fixture";
import type { OverviewApp, OverviewView } from "../overview-table/view";
import { Toolbar } from "../slots/toolbar";

const { overview, status, common } = CATALOGUE;

/** Next.js gives the address of the request on the server, and in the browser what the history holds. */
const address = vi.hoisted(() => ({ onServer: "", listeners: new Set<() => void>() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    const search = useSyncExternalStore(
      (listener) => {
        address.listeners.add(listener);
        return () => address.listeners.delete(listener);
      },
      () => window.location.search,
      () => address.onServer,
    );
    return new URLSearchParams(search);
  },
}));
/** A link inside the app, such as "Overview" in the menu. */
const follow = (url: string) =>
  act(() => {
    window.history.pushState(null, "", url);
    address.listeners.forEach((listener) => listener());
  });
const goBack = () =>
  act(async () => {
    const isBack = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
    window.history.back();
    await isBack;
  });

const APPS = [
  appOf(1, { name: "maps", status: "building", lastCommitAt: hoursAgo(9), topics: ["cli"] }),
  appOf(2, { name: "Atlas", status: "idea", lastCommitAt: null, latestRelease: null }),
  appOf(3, {
    name: "notes",
    status: "building",
    description: "Ghi chú",
    lastCommitAt: hoursAgo(1),
  }),
];

function List({ view }: { view: OverviewView }) {
  return (
    <>
      <ul data-view={view.layout} data-full={view.areDescriptionsFull} data-sort={view.sort}>
        {view.apps.map(({ id, name }) => (
          <li key={id}>{name}</li>
        ))}
      </ul>
      <button type="button" onClick={() => view.onSort?.("name")}>
        App
      </button>
    </>
  );
}
const page = (apps: readonly OverviewApp[] | undefined) => (
  <IntlProvider messages={{ overview, status, common }}>
    <Toolbar {...(apps && { apps })}>{(view) => <List view={view} />}</Toolbar>
  </IntlProvider>
);
function show(url = "/", apps: readonly OverviewApp[] | undefined = APPS) {
  window.history.pushState(null, "", url);
  return renderInTheme("light", page(apps));
}

const field = () => screen.getByRole<HTMLInputElement>("searchbox", { name: "Filter apps" });
const names = () => screen.queryAllByRole("listitem").map(({ textContent }) => textContent);
const choice = (name: RegExp | string) =>
  within(screen.getByRole("radiogroup", { name: "Status" })).getByRole("radio", { name });
const announced = (container: HTMLElement) =>
  container.querySelector("[aria-live=polite]")?.textContent;

let user: ReturnType<typeof userEvent.setup>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  window.localStorage.clear();
  address.onServer = "";
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe("the first view", () => {
  it("shows every app in the order it came, and leaves the address alone", () => {
    show("/");
    expect(names()).toEqual(["maps", "Atlas", "notes"]);
    expect(window.location.search).toBe("");
  });

  it("follows the address", () => {
    show("/?sort=name&status=building&q=NOTE");
    expect(names()).toEqual(["notes"]);
    expect(field()).toHaveValue("NOTE");
    expect(choice("Building (2)")).toBeChecked();
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveTextContent("Name");
  });

  it("the server already sends the filtered list, and the browser takes it over", async () => {
    address.onServer = "?status=building&q=notes";
    const html = renderToString(page(APPS));
    expect(html).toContain("<li>notes</li>");
    expect(html).not.toContain("<li>maps</li>");

    window.history.pushState(null, "", `/${address.onServer}`);
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = html;
    const onRecoverableError = vi.fn();
    const root = await act(() => hydrateRoot(container, page(APPS), { onRecoverableError }));
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(names()).toEqual(["notes"]);
    act(() => root.unmount());
    container.remove();
  });

  test.each(["?sort=foo&status=bar", "?q=a&q=b", `?q=${"x".repeat(5_000)}`, "?q=%E0%A4%A"])(
    "an address that holds nothing known gives the defaults: %.30s",
    (search) => {
      show(`/${search}`);
      expect(names()).toEqual(["maps", "Atlas", "notes"]);
      expect(field()).toHaveValue("");
    },
  );
});

describe("search", () => {
  it("filters at each key, and writes the address once, after a pause", async () => {
    show("/?x=1");
    const write = vi.spyOn(window.history, "replaceState");
    const entries = window.history.length;
    await user.type(field(), "no");
    expect(names()).toEqual(["notes"]);
    expect(write).not.toHaveBeenCalled();
    wait(1_000);
    expect(write).toHaveBeenCalledOnce();
    expect(window.location.search).toBe("?x=1&q=no");
    expect(window.history.length).toBe(entries);
    expect(field()).toHaveFocus();
  });

  it("writes the address at once when the focus leaves, so a link does not lose the text", async () => {
    show("/");
    await user.type(field(), "no");
    act(() => field().blur());
    expect(window.location.search).toBe("?q=no");
  });

  it("does not write into the address of another page", () => {
    show("/");
    fireEvent.change(field(), { target: { value: "no" } });
    window.history.pushState(null, "", "/settings");
    wait(1_000);
    expect(window.location.pathname + window.location.search).toBe("/settings");
  });

  it("keeps the text of a composing keyboard", () => {
    show("/");
    fireEvent.compositionStart(field());
    fireEvent.change(field(), { target: { value: "chu" } });
    fireEvent.change(field(), { target: { value: "chú" } });
    fireEvent.compositionEnd(field());
    expect(field()).toHaveValue("chú");
    expect(names()).toEqual(["notes"]);
  });

  it("takes no more text than the address may hold", () => {
    show("/");
    expect(field()).toHaveAttribute("maxlength", "200");
  });
});

describe("status and sort", () => {
  it("each choice is a step of its own, and Back takes it back", async () => {
    show("/");
    await user.click(choice("Building (2)"));
    expect(window.location.search).toBe("?status=building");
    await user.click(screen.getByRole("button", { name: "App" }));
    expect(window.location.search).toBe("?sort=name&status=building");
    expect(names()).toEqual(["maps", "notes"]);

    await goBack();
    expect(names()).toEqual(["maps", "notes"]);
    await goBack();
    expect(names()).toEqual(["maps", "Atlas", "notes"]);
    expect(choice("All (3)")).toBeChecked();
  });

  it("a choice right after typing keeps both, and Back keeps the text", async () => {
    show("/");
    await user.type(field(), "a");
    await user.click(choice("Idea (1)"));
    expect(window.location.search).toBe("?status=idea&q=a");
    await goBack();
    expect(window.location.search).toBe("?q=a");
    expect(field()).toHaveValue("a");
  });

  it("a choice that leaves the focus in the field keeps the text for Back too", async () => {
    show("/");
    await user.type(field(), "a");
    fireEvent.click(screen.getByRole("button", { name: "App" }));
    expect(window.location.search).toBe("?sort=name&q=a");
    await goBack();
    expect(window.location.search).toBe("?q=a");
  });

  it("a late word of Next.js about an address of the toolbar changes nothing", async () => {
    show("/");
    await user.type(field(), "no");
    wait(1_000);
    expect(window.location.search).toBe("?q=no");
    await user.type(field(), "te");
    act(() => address.listeners.forEach((listener) => listener()));
    expect(field()).toHaveValue("note");
  });

  it("Back drops a text that is not written yet", () => {
    show("/?q=maps");
    follow("/");
    fireEvent.change(field(), { target: { value: "no" } });
    window.history.replaceState(null, "", "/?q=maps");
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    wait(1_000);
    expect(field()).toHaveValue("maps");
    expect(window.location.search).toBe("?q=maps");
  });

  it("a link to the overview resets the toolbar", () => {
    show("/?status=idea&q=a");
    follow("/");
    expect(field()).toHaveValue("");
    expect(names()).toEqual(["maps", "Atlas", "notes"]);
  });

  test.each([
    ["attention", ["maps", "Atlas", "notes"]],
    ["name", ["Atlas", "maps", "notes"]],
    ["activity", ["notes", "maps", "Atlas"]],
    ["release", ["maps", "notes", "Atlas"]],
  ])("sort by %s", (sort, order) => {
    show(`/?sort=${sort}`);
    expect(names()).toEqual(order);
  });

  it("sorts names without regard to upper and lower case, and equal ones by attention", () => {
    const named = ["beta", "Zulu", "alpha", "Beta", "Alpha"];
    show(
      "/?sort=name",
      named.map((name, index) => appOf(index + 1, { name })),
    );
    expect(names()).toEqual(["alpha", "Alpha", "beta", "Beta", "Zulu"]);
  });

  it("offers every sort in the menu", async () => {
    show("/");
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Sort by" })).toBeInstanceOf(HTMLButtonElement),
    );
    screen.getByRole("combobox", { name: "Sort by" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getAllByRole("option").map(({ textContent }) => textContent)).toEqual([
      ...["Attention", "Name", "Last activity", "Latest release"],
    ]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(window.location.search).toBe("?sort=name");
  });

  it("the counts are those of all apps, and every status has the icon of its badge", () => {
    show("/?status=idea&q=atlas");
    const group = screen.getByRole("radiogroup", { name: "Status" });
    expect(
      within(group)
        .getAllByRole("radio")
        .map(({ textContent }) => textContent),
    ).toEqual([
      ...["All (3)", "Idea (1)", "Building (2)", "Released (0)", "Maintained (0)", "Archived (0)"],
    ]);
    for (const each of ["idea", "building", "released", "maintained", "archived"] as const) {
      const badge = renderInTheme(
        "light",
        <IntlProvider messages={{ overview, status, common }}>
          <StatusBadge status={each} />
        </IntlProvider>,
      );
      const drawing = badge.container.querySelector("svg")?.innerHTML;
      expect(drawing).toBeTruthy();
      const own = within(group).getByRole("radio", { name: new RegExp(`^${status[each]}`) });
      expect(own.querySelector("svg")?.innerHTML).toBe(drawing);
      badge.unmount();
    }
  });
});

describe("no match with Clear search", () => {
  test.each([
    ["/?q=zzz", 'No apps match "zzz".', ["Clear search"]],
    [
      "/?q=zzz&status=building",
      'No apps match "zzz" in Building.',
      ["Clear search", "Clear filters"],
    ],
    ["/?status=archived", "No apps match the status Archived.", ["Clear filters"]],
  ])("%s", (url, text, buttons) => {
    show(url);
    expect(screen.getByText(text)).toBeVisible();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    const region = within(screen.getByRole("region", { name: "Apps" }));
    expect(region.getAllByRole("button").map(({ textContent }) => textContent)).toEqual(buttons);
  });

  it("shows markup in the text as text", () => {
    show(`/?q=${encodeURIComponent("<b>x</b> {status}")}`);
    expect(screen.getByText('No apps match "<b>x</b> {status}".')).toBeVisible();
  });

  it("Clear search empties the field and the address at once, and the focus is in the field", async () => {
    show("/?status=building&q=zzz");
    await user.click(
      within(screen.getByRole("region")).getByRole("button", { name: "Clear search" }),
    );
    expect(field()).toHaveValue("");
    expect(field()).toHaveFocus();
    expect(window.location.search).toBe("?status=building");
    expect(names()).toEqual(["maps", "notes"]);
  });

  it("Clear filters keeps the text, and the focus is not lost", async () => {
    show("/?status=archived&q=map");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(window.location.search).toBe("?q=map");
    expect(names()).toEqual(["maps"]);
    expect(field()).toHaveFocus();
  });
});

describe("the count is announced once", () => {
  it("after a pause, and not at the start", async () => {
    const { container } = show("/?q=o");
    wait(5_000);
    expect(announced(container)).toBe("");
    await user.type(field(), "te");
    expect(announced(container)).toBe("");
    wait(1_000);
    expect(announced(container)).toBe("1 app shown");
  });

  it("again for the same number, so that it is heard", async () => {
    const { container } = show("/");
    await user.click(choice("Building (2)"));
    wait(1_000);
    expect(announced(container)).toBe("2 apps shown");
    await user.click(screen.getByRole("button", { name: "App" }));
    expect(announced(container)).toBe("");
    wait(1_000);
    expect(announced(container)).toBe("2 apps shown");
  });

  it("not when an app is hidden or the list loads again", async () => {
    const { container, rerender } = show("/");
    await user.click(choice("All (3)"));
    rerender(page(APPS.slice(1)));
    wait(5_000);
    expect(announced(container)).toBe("");
    await user.click(choice("Building (1)"));
    wait(1_000);
    rerender(page(APPS));
    wait(5_000);
    expect(announced(container)).toBe("1 app shown");
  });

  it("says 0 too", async () => {
    const { container } = show("/");
    await user.type(field(), "zzz");
    wait(1_000);
    expect(announced(container)).toBe("0 apps shown");
  });
});

describe("while the apps load", () => {
  it("the toolbar works, without numbers and without a text for no match", async () => {
    window.history.pushState(null, "", "/?status=idea");
    const { container } = renderInTheme("light", page(undefined));
    expect(choice("Idea")).toBeChecked();
    expect(screen.getByRole("list")).toBeInTheDocument();
    await user.type(field(), "a");
    wait(5_000);
    expect(announced(container)).toBe("");
  });

  it("what was typed meanwhile and the focus stay when the apps come", async () => {
    window.history.pushState(null, "", "/");
    const { rerender } = renderInTheme("light", <div key="loading">{page(undefined)}</div>);
    await user.type(field(), "note");
    const before = field();
    rerender(<div key="loaded">{page(APPS)}</div>);
    expect(field()).not.toBe(before);
    expect(field()).toHaveValue("note");
    expect(field()).toHaveFocus();
    expect(names()).toEqual(["notes"]);
  });

  test.each([
    ["radio", "All"],
    ["combobox", "Sort by"],
    ["switch", "Full descriptions"],
    ["radio", "Table"],
  ])("so does the focus on another control: %s %s", (role, name) => {
    window.history.pushState(null, "", "/");
    const { rerender } = renderInTheme("light", <div key="loading">{page(undefined)}</div>);
    const control = () => screen.getByRole(role, { name: new RegExp(`^${name}`) });
    act(() => control().focus());
    const before = control();
    rerender(<div key="loaded">{page(APPS)}</div>);
    expect(control()).not.toBe(before);
    expect(control()).toHaveFocus();
  });

  it("a later toolbar does not take the focus", async () => {
    const { unmount } = show("/");
    await user.click(field());
    unmount();
    await Promise.resolve();
    show("/");
    expect(field()).not.toHaveFocus();
  });
});

describe("the look of the list", () => {
  it("full descriptions and cards are remembered in this browser", async () => {
    const { container, unmount } = show("/");
    const list = () => container.querySelector("ul")?.dataset;
    expect(list()).toMatchObject({ view: "table", full: "false" });
    await user.click(screen.getByRole("switch", { name: "Full descriptions" }));
    await user.click(screen.getByRole("radio", { name: "Cards" }));
    expect(list()).toMatchObject({ view: "cards", full: "true" });
    expect(window.location.search).toBe("");
    unmount();

    const again = show("/");
    expect(again.container.querySelector("ul")?.dataset).toMatchObject({
      view: "cards",
      full: "true",
    });
  });

  it("an unknown stored value is the default", () => {
    for (const key of ["devboard_overview_layout", "devboard_overview_descriptions"]) {
      window.localStorage.setItem(key, "constructor");
    }
    const { container } = show("/");
    expect(container.querySelector("ul")?.dataset).toMatchObject({ view: "table", full: "false" });
  });

  it("works for this page in a browser that stores nothing", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("refused", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("refused", "SecurityError");
    });
    show("/");
    await user.click(screen.getByRole("switch", { name: "Full descriptions" }));
    expect(screen.getByRole("switch", { name: "Full descriptions" })).toBeChecked();
    await user.click(screen.getByRole("switch", { name: "Full descriptions" }));
    expect(screen.getByRole("switch", { name: "Full descriptions" })).not.toBeChecked();
  });
});
