import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HouseIcon } from "lucide-react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast, Toaster } from "@/components/ui/sonner";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { callApi, NoAnswerError } from "@/platform/http/client";
import { renderInTheme } from "@/tests/helpers/theme";
import { appOf, appsOf, NOW } from "../overview-table/apps.fixture";
import type { OverviewApp } from "../overview-table/view";
import { APP_LIST } from "../visibility-changes";
import { CommandPalette } from "./command-palette";
import { loadPalette } from "./load-palette";

vi.mock("@/platform/http/client", { spy: true });
vi.mock("./load-palette", { spy: true });

/** The address, as Next.js gives it: `push` changes the page. */
const address = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = {
    path: "/settings/sync",
    pushed: [] as string[],
    replaced: [] as string[],
    tell: () => listeners.forEach((listener) => listener()),
    go: (path: string) => {
      state.path = path;
      state.tell();
    },
    listen: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return state;
});
vi.mock("next/navigation", () => ({
  usePathname: () => useSyncExternalStore(address.listen, () => address.path),
  useRouter: () => ({
    push: (path: string) => {
      address.pushed.push(path);
      address.go(path);
    },
    replace: (path: string) => {
      address.replaced.push(path);
      address.go(path);
    },
  }),
}));

const { palette, appActions, common, shell } = CATALOGUE;
const action = vi.fn();
const api = {
  apps: [] as OverviewApp[],
  answer: undefined as (() => Promise<unknown>) | undefined,
};
let client: QueryClient;

const { go } = address;

beforeEach(() => {
  address.go = go;
  action.mockReset();
  Object.assign(api, { apps: appsOf(4), answer: undefined });
  Object.assign(address, { path: "/settings/sync", pushed: [], replaced: [] });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(callApi).mockImplementation((async (method: string, _path: string, input: never) => {
    if (method === "patch") {
      const { appId } = (input as { path: { appId: string } }).path;
      api.apps = api.apps.filter(({ id }) => id !== appId);
      return { data: {}, meta: {} };
    }
    await api.answer?.();
    return {
      data: api.apps,
      meta: { serverTime: NOW, total: api.apps.length, nextCursor: null },
    };
  }) as never);
});
afterEach(async () => {
  vi.useRealTimers();
  toast.dismiss();
  await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
  cleanup();
  vi.mocked(loadPalette).mockRestore();
});

function Page() {
  const path = useSyncExternalStore(address.listen, () => address.path);
  return (
    <main tabIndex={-1}>
      <h1>{path === "/" ? "Overview" : path}</h1>
      <button type="button">Somewhere</button>
      <input aria-label="A field" />
    </main>
  );
}

function show() {
  return renderInTheme(
    "light",
    <QueryClientProvider client={client}>
      <IntlProvider messages={{ palette, appActions, common, shell }}>
        <CommandPalette
          pages={[
            { id: "overview", label: "Overview", Icon: HouseIcon, href: "/" },
            {
              id: "appearance",
              label: "Settings › Appearance",
              Icon: HouseIcon,
              href: "/settings/appearance",
            },
          ]}
          actions={[{ id: "theme", label: "Toggle theme", Icon: HouseIcon, run: action }]}
        />
        <Page />
        <Toaster label="Notifications" closeLabel="Close" />
      </IntlProvider>
    </QueryClientProvider>,
  );
}

const trigger = () => screen.getByRole("button", { name: "Search apps and actions" });
const dialog = () => screen.queryByRole("dialog", { name: "Command palette" });
const field = () => screen.getByRole("combobox", { name: "Search apps and actions" });
const options = () => screen.queryAllByRole("option").map((option) => option.textContent);
const active = () => screen.getByRole("option", { selected: true }).textContent;
const pressOpen = (init: KeyboardEventInit = { ctrlKey: true }) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "k", code: "KeyK", ...init });

/** Opens the palette and waits for its apps. */
async function open() {
  const user = userEvent.setup();
  await user.click(trigger());
  await screen.findByRole("group", { name: "Apps" });
  return user;
}

describe("Command palette (R-044)", () => {
  it("finds an app and opens it", async () => {
    show();
    const user = await open();
    expect(field()).toHaveFocus();

    await user.type(field(), "app-2");
    expect(active()).toBe("octo/app-2");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(address.pushed).toEqual(["/apps/octo/app-2"]));
    expect(dialog()).toBeNull();
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])("opens by the keys %o", async (keys) => {
    show();
    expect(pressOpen(keys)).toBe(false);
    expect(dialog()).toBeVisible();
    await waitFor(() => expect(field()).toHaveFocus());
  });

  it("Esc returns focus to the element that had it", async () => {
    show();
    const user = userEvent.setup();
    const before = screen.getByRole("button", { name: "Somewhere" });
    before.focus();
    pressOpen();
    await waitFor(() => expect(field()).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(before).toHaveFocus());
    expect(dialog()).toBeNull();
  });

  it("returns focus also when the part is already there, by keys and by the button", async () => {
    show();
    const user = await open();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger()).toHaveFocus());
    const before = screen.getByRole("button", { name: "Somewhere" });
    for (const opener of [before, trigger()]) {
      act(() => opener.focus());
      if (opener === before) pressOpen();
      else fireEvent.click(opener);
      await waitFor(() => expect(field()).toHaveFocus());
      await user.keyboard("{Escape}");
      await waitFor(() => expect(opener).toHaveFocus());
    }
  });

  it("returns focus to its button also in a browser that does not focus a pressed button", async () => {
    show();
    fireEvent.click(trigger());
    await waitFor(() => expect(field()).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("starts empty each time", async () => {
    show();
    const user = await open();
    await user.type(field(), "app-2");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog()).toBeNull());
    await open();
    expect(field()).toHaveValue("");
    expect(options()).toHaveLength(7);
  });

  it("asks the server only when it opens, and not again for a list that is new", async () => {
    show();
    await act(() => Promise.resolve());
    expect(callApi).not.toHaveBeenCalled();
    expect(loadPalette).not.toHaveBeenCalled();
    const user = await open();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog()).toBeNull());
    await open();
    expect(callApi).toHaveBeenCalledTimes(1);
  });
});

describe("keys that open", () => {
  it.each([
    { ctrlKey: true, shiftKey: true },
    { ctrlKey: true, altKey: true },
    { ctrlKey: true, metaKey: true },
    {},
    { ctrlKey: true, key: "j", code: "KeyJ" },
    { ctrlKey: true, isComposing: true },
    // A Dvorak keyboard has another letter on this place.
    { ctrlKey: true, key: "t", code: "KeyK" },
  ])("not by %o", (keys) => {
    show();
    expect(pressOpen(keys)).toBe(true);
    expect(dialog()).toBeNull();
  });

  it("opens with a keyboard of other letters", () => {
    show();
    pressOpen({ ctrlKey: true, key: "л", code: "KeyK" });
    expect(dialog()).toBeVisible();
  });

  it("opens out of a text field", () => {
    show();
    screen.getByRole("textbox", { name: "A field" }).focus();
    pressOpen();
    expect(dialog()).toBeVisible();
  });

  it.each(["dialog", "alertdialog", "menu", "listbox"])("not while a %s is open", (role) => {
    show();
    const other = document.createElement("div");
    other.setAttribute("role", role);
    other.dataset.state = "open";
    document.body.append(other);
    // The browser must not take the keys for its own search either.
    expect(pressOpen()).toBe(false);
    expect(dialog()).toBeNull();
    // It is still in the page while it fades out.
    other.dataset.state = "closed";
    pressOpen();
    expect(dialog()).toBeVisible();
    other.remove();
  });

  it("does nothing more while it is open, also not in the browser", async () => {
    show();
    const user = await open();
    await user.type(field(), "app-2");
    expect(pressOpen()).toBe(false);
    expect(field()).toHaveValue("app-2");
    expect(dialog()).toBeVisible();
  });

  it("leaves keys alone that something else has used", () => {
    show();
    const used = (event: Event) => event.preventDefault();
    document.body.addEventListener("keydown", used);
    pressOpen();
    document.body.removeEventListener("keydown", used);
    expect(dialog()).toBeNull();
  });
});

describe("search", () => {
  const find = async (apps: OverviewApp[], query: string) => {
    api.apps = apps;
    show();
    await open();
    fireEvent.change(field(), { target: { value: query } });
    return options();
  };

  it("puts the app with exactly this name first", async () => {
    const apps = [
      appOf(10),
      appOf(1, { id: "tagged", name: "zebra", topics: ["app-1"] }),
      appOf(1),
      appOf(12),
    ];
    const found = await find(apps, "app-1");
    expect(found[0]).toBe("octo/app-1");
    expect(active()).toBe("octo/app-1");
    expect(found).toHaveLength(4);
  });

  it.each([
    ["composed", "ứng dụng".normalize("NFC")],
    ["decomposed", "ứng dụng".normalize("NFD")],
    ["without accents and in capitals", "UNG DUNG"],
    ["with spaces around", "  ứng dụng  "],
  ])("finds a name with accents: %s", async (_, query) => {
    for (const form of ["NFC", "NFD"]) {
      const name = "ứng dụng".normalize(form);
      const found = await find([appOf(1), appOf(2, { name })], query);
      expect(found).toEqual([`octo/${name}`]);
      cleanup();
      client.clear();
    }
  });

  it("puts the best section and the best app first from the first letter on", async () => {
    await find([appOf(1, { name: "x-ray" }), appOf(2, { name: "ray" })], "r");
    expect(options()[0]).toBe("octo/ray");
    fireEvent.change(field(), { target: { value: "Toggle" } });
    expect(options()).toEqual(["Toggle theme"]);
  });

  it("puts a page before an app that matches less well", async () => {
    expect(await find([appOf(1, { name: "rover" })], "over")).toEqual(["Overview", "octo/rover"]);
    expect(active()).toBe("Overview");
  });

  it("finds by topic and by owner/name, and not by letters spread over two topics", async () => {
    const apps = [appOf(1, { topics: ["cli", "zsh"] }), appOf(2)];
    expect(await find(apps, "zsh")).toEqual(["octo/app-1"]);
    fireEvent.change(field(), { target: { value: "octo/app-2" } });
    expect(options()).toEqual(["octo/app-2"]);
    fireEvent.change(field(), { target: { value: "clizsh" } });
    expect(options()).toEqual([]);
  });

  it("shows names as text", async () => {
    const name = "<img src=x onerror=alert(1)>";
    await find([appOf(1, { name })], "img");
    expect(options()).toEqual([`octo/${name}`]);
    expect(document.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("option"));
    await waitFor(() => expect(address.pushed).toEqual([`/apps/octo/${encodeURIComponent(name)}`]));
  });

  it("says that nothing is found, and tells the number after a pause", async () => {
    show();
    const user = await open();
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const counts = () =>
      screen
        .getAllByRole("status")
        .map((status) => status.textContent)
        .join("");

    fireEvent.change(field(), { target: { value: "app-" } });
    act(() => void vi.advanceTimersByTime(499));
    expect(counts()).toBe("");
    fireEvent.change(field(), { target: { value: "app-1" } });
    act(() => void vi.advanceTimersByTime(499));
    expect(counts()).toBe("");
    act(() => void vi.advanceTimersByTime(1));
    expect(counts()).toBe("1 result");

    fireEvent.change(field(), { target: { value: "xyzzy" } });
    expect(screen.getByText('No results for "xyzzy".')).toBeVisible();
    act(() => void vi.advanceTimersByTime(500));
    expect(counts()).toBe("No results");
    expect(field()).toHaveAttribute("aria-expanded", "false");
    vi.useRealTimers();
    await user.clear(field());
    expect(counts()).toBe("");
  });
});

describe("while the apps load", () => {
  it("shows placeholders and the commands, then selects the best result", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    api.answer = () => promise;
    show();
    const user = userEvent.setup();
    await user.click(trigger());
    await screen.findByRole("group", { name: "Go to" });
    expect(screen.getByText("Loading apps…")).toHaveAttribute("role", "status");
    expect(screen.getByRole("listbox", { hidden: true })).toHaveAttribute("aria-busy", "true");
    expect(document.querySelector("[data-slot=skeleton]")).not.toBeNull();

    await user.type(field(), "app");
    expect(active()).toBe("Settings › Appearance");
    await user.type(field(), "-3");
    expect(screen.queryByText(/^No results for/)).toBeNull();
    await user.type(field(), "{Backspace}{Backspace}");
    await act(() => Promise.resolve(resolve()));

    await screen.findByRole("group", { name: "Apps" });
    await waitFor(() => expect(active()).toBe("octo/app-0"));
    expect(screen.queryByText("Loading apps…")).toBeNull();
    expect(document.querySelector("[aria-busy=true]")).toBeNull();
  });

  it("keeps an option that the owner has chosen with the arrow keys", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    api.answer = () => promise;
    show();
    const user = userEvent.setup();
    await user.click(trigger());
    await screen.findByRole("group", { name: "Go to" });
    await user.keyboard("{ArrowDown}");
    expect(active()).toBe("Settings › Appearance");
    await act(() => Promise.resolve(resolve()));
    await screen.findByRole("group", { name: "Apps" });
    expect(active()).toBe("Settings › Appearance");
  });

  it("forgets the chosen option when the owner types on", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    api.answer = () => promise;
    show();
    const user = userEvent.setup();
    await user.click(trigger());
    await screen.findByRole("group", { name: "Go to" });
    await user.keyboard("{ArrowDown}app");
    await act(() => Promise.resolve(resolve()));
    await screen.findByRole("group", { name: "Apps" });
    expect(active()).toBe("octo/app-0");
  });
});

it("scrolls to the option that is active now, and to the heading above the first one", async () => {
  show();
  const user = await open();
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  const last = () => (scroll.mock.contexts as Element[]).slice(-2).map((at) => at.textContent);
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(last()[1]).toBe("octo/app-2");
  await user.keyboard("{Home}");
  expect(last()).toEqual(["Apps", "octo/app-0"]);
  scroll.mockRestore();
});

describe("App search unavailable (R-044)", () => {
  it("shows the groups Go to and Actions with the note", async () => {
    api.answer = () => Promise.reject(new NoAnswerError());
    show();
    await userEvent.click(trigger());
    expect(await screen.findByText("App search unavailable")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("group", { name: "Apps" })).toBeNull();
    expect(screen.getByRole("group", { name: "Go to" })).toBeVisible();
    expect(screen.getByRole("group", { name: "Actions" })).toBeVisible();
    expect(options()).toEqual(["Overview", "Settings › Appearance", "Toggle theme"]);
  });

  it("keeps the apps it knows when a new list cannot load", async () => {
    show();
    const user = await open();
    await user.keyboard("{Escape}");
    api.answer = () => Promise.reject(new NoAnswerError());
    await act(() => client.invalidateQueries());
    await open();
    expect(screen.queryByText("App search unavailable")).toBeNull();
    expect(options()).toContain("octo/app-1");
  });

  it.each(["fails", "never comes"])(
    "works without the part of the palette that %s",
    async (how) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(loadPalette).mockReturnValue(
        how === "fails" ? Promise.reject(new Error("chunk")) : new Promise(() => undefined),
      );
      show();
      pressOpen();
      if (how === "never comes") {
        expect(screen.getByRole("textbox", { name: "Search apps and actions" })).toHaveFocus();
        expect(screen.queryByText("App search unavailable")).toBeNull();
        act(() => void vi.advanceTimersByTime(3_000));
      }
      expect(await screen.findByText("App search unavailable")).toHaveAttribute("role", "status");
      const goTo = screen.getByRole("group", { name: "Go to" });
      fireEvent.click(within(goTo).getByRole("button", { name: "Overview" }));
      await waitFor(() => expect(address.pushed).toEqual(["/"]));
      expect(dialog()).toBeNull();

      // The next time it is asked for again.
      vi.mocked(loadPalette).mockReturnValue(new Promise(() => undefined));
      pressOpen();
      expect(screen.getByRole("textbox", { name: "Search apps and actions" })).toHaveFocus();
      expect(screen.queryByText("App search unavailable")).toBeNull();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await waitFor(() => expect(dialog()).toBeNull());
      vi.mocked(loadPalette).mockRestore();
      await open();
      expect(options()).toContain("octo/app-1");
    },
  );

  it("moves the focus from the field to the first entry when the part does not come", async () => {
    const part = Promise.withResolvers<never>();
    vi.mocked(loadPalette).mockReturnValue(part.promise);
    show();
    pressOpen();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "Search apps and actions" }), "over");
    await act(() => Promise.resolve(part.reject(new Error("chunk"))));

    const first = await screen.findByRole("button", { name: "Overview" });
    expect(first).toHaveFocus();
    // The dialog moves a lost focus to itself one step later.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(first).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(address.pushed).toEqual(["/"]));
  });

  it("leaves the focus where it is if it is not in the field", async () => {
    const part = Promise.withResolvers<never>();
    vi.mocked(loadPalette).mockReturnValue(part.promise);
    show();
    pressOpen();
    act(() => dialog()?.focus());
    await act(() => Promise.resolve(part.reject(new Error("chunk"))));
    await screen.findByRole("button", { name: "Overview" });
    expect(dialog()).toHaveFocus();
  });

  it("keeps what the owner types while the part loads", async () => {
    const part = Promise.withResolvers<Awaited<ReturnType<typeof loadPalette>>>();
    const real = await vi.importActual<{ loadPalette: typeof loadPalette }>("./load-palette");
    vi.mocked(loadPalette).mockReturnValue(part.promise);
    show();
    pressOpen();
    await userEvent.type(screen.getByRole("textbox", { name: "Search apps and actions" }), "app-3");
    const loaded = await real.loadPalette();
    await act(() => Promise.resolve(part.resolve(loaded)));
    await waitFor(() => expect(active()).toBe("octo/app-3"));
    expect(field()).toHaveFocus();
    expect(field()).toHaveValue("app-3");
    expect((field() as HTMLInputElement).selectionStart).toBe(5);
  });
});

describe("the part of the palette", () => {
  it.each(["comes", "fails"])("changes nothing under the hands when it %s late", async (how) => {
    const part = Promise.withResolvers<Awaited<ReturnType<typeof loadPalette>>>();
    const real = await vi.importActual<{ loadPalette: typeof loadPalette }>("./load-palette");
    const loaded = await real.loadPalette();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(loadPalette).mockReturnValue(part.promise);
    show();
    pressOpen();
    act(() => void vi.advanceTimersByTime(3_000));
    if (how === "comes") part.resolve(loaded);
    else part.reject(new Error("chunk"));
    await act(() => Promise.resolve());
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("button", { name: "Toggle theme" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Toggle theme" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  });

  it("can close while it loads", async () => {
    vi.mocked(loadPalette).mockReturnValue(new Promise(() => undefined));
    show();
    pressOpen();
    await userEvent.keyboard("app{Escape}");
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it("loads when the owner comes near the button, and a failure then is silent", async () => {
    vi.mocked(loadPalette).mockRejectedValueOnce(new Error("chunk"));
    show();
    await userEvent.hover(trigger());
    expect(loadPalette).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    await open();
    expect(options()).toContain("octo/app-1");
  });
});

it.each([
  ["MacIntel", "⌘K"],
  ["Linux x86_64", "Ctrl K"],
])("shows the keys of %s", (platform, keys) => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  show();
  expect(trigger()).toHaveTextContent(keys);
  expect(trigger()).toHaveAttribute("aria-keyshortcuts", "Control+K Meta+K");
  vi.restoreAllMocks();
});

describe("actions", () => {
  it("runs once when the option is pressed twice, and does not open while it waits", async () => {
    show();
    await open();
    const option = screen.getByRole("option", { name: "Toggle theme" });
    fireEvent.click(option);
    fireEvent.click(option);
    pressOpen();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(dialog()).toBeNull();
    pressOpen();
    expect(dialog()).toBeVisible();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("takes no focus when the hide ends on another page", async () => {
    address.path = "/apps/octo/app-1";
    address.go = (path) => {
      address.path = path === "/" ? "/inbox" : path;
      address.tell();
    };
    show();
    await open();
    fireEvent.click(screen.getByRole("option", { name: "Hide octo/app-1" }));
    await waitFor(() => expect(address.path).toBe("/inbox"));
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveFocus();
  });

  it("closes first, returns the focus, and then acts", async () => {
    show();
    const before = screen.getByRole("button", { name: "Somewhere" });
    before.focus();
    action.mockImplementation(() => {
      expect(dialog()).toBeNull();
      expect(before).toHaveFocus();
    });
    pressOpen();
    fireEvent.click(await screen.findByRole("option", { name: "Toggle theme" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(action.mock.results[0]?.type).toBe("return");
    expect(before).toHaveFocus();
  });

  it("names the app of the page, and only there", async () => {
    show();
    await open();
    expect(options().filter((name) => name?.startsWith("Hide"))).toEqual([]);
    await userEvent.keyboard("{Escape}");
    act(() => address.go("/apps/OCTO/App-1/packages"));
    await open();
    expect(screen.getByRole("group", { name: "Actions" })).toHaveTextContent("Hide octo/app-1");
  });

  it.each(["/apps/octo/unknown", "/apps/%E0%A4%A/x", "/apps/octo"])(
    "has nothing to hide at %s",
    async (path) => {
      address.path = path;
      show();
      await open();
      expect(options().filter((name) => name?.startsWith("Hide"))).toEqual([]);
    },
  );

  it("does only the first of two entries that are pressed before the palette is gone", async () => {
    show();
    await open();
    const [first, second] = [/^Settings › Appearance$/, /^Toggle theme$/].map((name) =>
      screen.getByRole("option", { name }),
    ) as [HTMLElement, HTMLElement];
    act(() => {
      fireEvent.click(first);
      fireEvent.click(second);
    });
    await waitFor(() => expect(address.pushed).toEqual(["/settings/appearance"]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(address.pushed).toEqual(["/settings/appearance"]);
    expect(action).not.toHaveBeenCalled();
  });

  it("hides the app and focuses the heading of the overview (R-007)", async () => {
    address.path = "/apps/octo/app-1";
    show();
    const user = await open();
    await user.type(field(), "hide");
    await user.keyboard("{Enter}");

    // "Back" must not lead to the app again.
    await waitFor(() => expect(address.replaced).toEqual(["/"]));
    expect(address.pushed).toEqual([]);
    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toHaveFocus();
    expect(
      await screen.findByText("octo/app-1 hidden. It won't sync until you unhide it."),
    ).toBeVisible();
    expect(callApi).toHaveBeenCalledWith("patch", "/api/v1/apps/{appId}", {
      path: { appId: "id-1" },
      body: { visibility: "hidden" },
      keepalive: true,
    });
    // The focus does not go back to the button of the palette later.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();

    await open();
    expect(options()).not.toContain("octo/app-1");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog()).toBeNull());
    trigger().focus();
    act(() => address.go("/inbox"));
    act(() => address.go("/"));
    expect(trigger()).toHaveFocus();
  });

  it("tells an app from one whose name only starts the same", async () => {
    api.apps = [appOf(1), appOf(10)];
    address.path = "/apps/octo/app-10";
    show();
    await open();
    expect(options()).toContain("Hide octo/app-10");
  });

  it("does not take the focus on a later visit of the overview", async () => {
    address.path = "/apps/octo/app-1";
    show();
    await open();
    fireEvent.click(screen.getByRole("option", { name: "Overview" }));
    await waitFor(() => expect(address.pushed).toEqual(["/"]));
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveFocus();
  });

  it("drops an app that is hidden meanwhile, and marks another option", async () => {
    show();
    await open();
    expect(active()).toBe("octo/app-0");
    act(
      () =>
        void client.setQueryData<{ apps: OverviewApp[] }>(
          APP_LIST,
          (list) => list && { ...list, apps: list.apps.slice(1) },
        ),
    );
    await waitFor(() => expect(options()).not.toContain("octo/app-0"));
    await waitFor(() => expect(active()).toBe("octo/app-1"));
    const id = field().getAttribute("aria-activedescendant");
    expect(document.getElementById(String(id))).toHaveTextContent("octo/app-1");
  });
});
