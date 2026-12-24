import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import type { Preferences, Theme } from "@/lib/preferences";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides } from "@/tests/helpers/theme";
import { DensityPreference } from "./density-preference";
import { ThemeMenu } from "./theme-menu";
import { ThemePreference } from "./theme-preference";
import { ThemeSync } from "./theme-sync";

const root = document.documentElement;
const user = userEvent.setup();

/** The screen of the operating system. */
let system: { isDark: boolean; listeners: Set<() => void> };
const turnSystem = (isDark: boolean) =>
  act(() => {
    system.isDark = isDark;
    system.listeners.forEach((tell) => tell());
  });

/** Like `BroadcastChannel`, but at once: an object does not hear itself. */
class Channel extends EventTarget {
  static all = new Set<Channel>();
  constructor(readonly name: string) {
    super();
    Channel.all.add(this);
  }
  postMessage(data: unknown) {
    for (const other of Channel.all) {
      if (other !== this && other.name === this.name) {
        other.dispatchEvent(new MessageEvent("message", { data }));
      }
    }
  }
  close() {
    Channel.all.delete(this);
  }
}
/** Another tab of the same browser. */
const otherTab = () => {
  const [own] = Channel.all;
  if (!own) throw new Error("The page does not listen.");
  return new Channel(own.name);
};

const cookieNames = () =>
  document.cookie
    .split("; ")
    .map((pair) => pair.split("=")[0] ?? "")
    .filter(Boolean);
const forgetCookies = () => {
  for (const name of cookieNames()) document.cookie = `${name}=; Path=/; Max-Age=0`;
};

/** What the server sends: the attributes of `app/layout.tsx`, and `ThemeSync` in the body. */
function open(choice: Partial<Preferences>, children?: ReactNode) {
  const { theme = "system", density = "compact" } = choice;
  root.dataset.theme = theme;
  root.dataset.density = density;
  root.classList.toggle("dark", theme === "dark");
  return render(
    <IntlProvider messages={CATALOGUE}>
      <ThemeSync theme={theme} density={density} />
      {children}
    </IntlProvider>,
  );
}
const isDark = () => root.classList.contains("dark");

beforeEach(() => {
  system = { isDark: false, listeners: new Set() };
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query === "(prefers-color-scheme: dark)" && system.isDark;
    },
    addEventListener: (_type: string, tell: () => void) => system.listeners.add(tell),
    removeEventListener: (_type: string, tell: () => void) => system.listeners.delete(tell),
  }));
  vi.stubGlobal("BroadcastChannel", Channel);
});
afterEach(() => {
  cleanup();
  forgetCookies();
  Channel.all.clear();
  root.removeAttribute("class");
  delete root.dataset.theme;
  delete root.dataset.density;
});

describe("ThemeSync", () => {
  it("sets the theme of the system when the script before the first paint did not run", () => {
    system.isDark = true;

    open({ theme: "system" });

    expect(isDark()).toBe(true);
  });

  it("system follows the operating system while the page is open", () => {
    open({ theme: "system" });

    turnSystem(true);
    expect(isDark()).toBe(true);
    turnSystem(false);
    expect(isDark()).toBe(false);
  });

  it.each(["light", "dark"] as const)("%s does not follow the operating system", (theme) => {
    open({ theme });

    turnSystem(true);
    expect(isDark()).toBe(theme === "dark");
    turnSystem(false);
    expect(isDark()).toBe(theme === "dark");
  });

  it("keeps the dark theme of the system when the server changes from Dark to System", () => {
    system.isDark = true;
    const { rerender } = open({ theme: "dark" });

    // React changes the attributes of `<html>` before it runs the effects.
    root.dataset.theme = "system";
    root.removeAttribute("class");
    rerender(<ThemeSync theme="system" density="compact" />);

    expect(isDark()).toBe(true);
  });

  it("a choice in another tab changes this one", () => {
    open({ theme: "light" });

    act(() => otherTab().postMessage({ theme: "dark", density: "comfortable" }));

    expect(isDark()).toBe(true);
    expect(root.dataset).toMatchObject({ theme: "dark", density: "comfortable" });
  });

  it.each([undefined, null, "dark", 7, { theme: "blue", density: "<b>" }, { theme: ["dark"] }])(
    "a message with %j changes nothing",
    (data) => {
      open({ theme: "light" });

      act(() => otherTab().postMessage(data));

      expect(isDark()).toBe(false);
      expect(root.dataset).toMatchObject({ theme: "light", density: "compact" });
    },
  );

  const goBack = (persisted: boolean) =>
    act(() => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted }));
    });

  it("a page that the browser kept for Back takes over what was chosen since", () => {
    open({ theme: "light" });
    document.cookie = "devboard_theme=dark; Path=/";

    goBack(false);
    expect(isDark()).toBe(false);
    goBack(true);
    expect(isDark()).toBe(true);
    expect(root.dataset.density).toBe("compact");
  });

  it("listens to nothing any more after it is gone", () => {
    const { unmount } = open({ theme: "system" });

    unmount();

    expect(system.listeners.size).toBe(0);
    expect(Channel.all.size).toBe(0);
  });

  it("works in a browser that refuses the channel", () => {
    vi.stubGlobal("BroadcastChannel", function Refused() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    open({ theme: "system" });

    turnSystem(true);

    expect(isDark()).toBe(true);
  });
});

describe("the menu in the top bar", () => {
  const openMenu = async () => {
    await user.click(screen.getByRole("button", { name: "Change theme" }));
    return screen.findByRole("menu");
  };

  it("names the three themes and marks the current one", async () => {
    open({ theme: "dark" }, <ThemeMenu />);

    await openMenu();

    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual(["Light", "Dark", "System"]);
    expect(screen.getByRole("menuitemradio", { checked: true })).toHaveTextContent("Dark");
  });

  it.each<[Theme, string, boolean]>([
    ["light", "Dark", true],
    ["dark", "Light", false],
  ])("from %s to %s without a reload, and the cookie keeps it", async (theme, name, dark) => {
    open({ theme }, <ThemeMenu />);

    await openMenu();
    await user.click(screen.getByRole("menuitemradio", { name }));

    expect(isDark()).toBe(dark);
    expect(document.cookie).toBe(`devboard_theme=${name.toLowerCase()}`);
    await openMenu();
    expect(screen.getByRole("menuitemradio", { checked: true })).toHaveTextContent(name);
  });

  it("System takes the theme of the operating system at once", async () => {
    system.isDark = true;
    open({ theme: "light" }, <ThemeMenu />);

    await openMenu();
    await user.click(screen.getByRole("menuitemradio", { name: "System" }));

    expect(isDark()).toBe(true);
  });

  it("works with the keyboard and returns the focus", async () => {
    open({ theme: "light" }, <ThemeMenu />);
    const button = screen.getByRole("button", { name: "Change theme" });

    button.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{ArrowDown}{Enter}");

    expect(isDark()).toBe(true);
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("tells the other tabs", async () => {
    open({ theme: "light", density: "comfortable" }, <ThemeMenu />);
    const heard = vi.fn();
    otherTab().addEventListener("message", (event) => {
      heard((event as MessageEvent<unknown>).data);
    });

    await openMenu();
    await user.click(screen.getByRole("menuitemradio", { name: "Dark" }));

    expect(heard).toHaveBeenCalledExactlyOnceWith({ theme: "dark", density: "comfortable" });
  });

  it("changes the theme of the page when the browser refuses cookies", async () => {
    open({ theme: "light" }, <ThemeMenu />);
    vi.spyOn(document, "cookie", "set").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });

    await openMenu();
    await user.click(screen.getByRole("menuitemradio", { name: "Dark" }));

    expect(isDark()).toBe(true);
    await openMenu();
    expect(screen.getByRole("menuitemradio", { checked: true })).toHaveTextContent("Dark");
  });

  it("has no axe violation, closed and open, and keeps the focus style", async () => {
    const { container } = open({ theme: "light" }, <ThemeMenu />);

    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
    await expectNoAxeViolations(await openMenu());
  });
});

describe("the choices of Settings", () => {
  it("the theme tiles show the stored choice and change it", async () => {
    open({ theme: "dark" }, <ThemePreference initial="dark" />);

    const group = screen.getByRole("radiogroup", { name: "Theme" });
    expect(group).toBeVisible();
    expect(screen.getAllByRole("radio").map((radio) => radio.textContent)).toEqual([
      "Light",
      "Dark",
      "System",
    ]);
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Light" }));

    expect(screen.getByRole("radio", { name: "Light" })).toBeChecked();
    expect(isDark()).toBe(false);
  });

  it("the density is chosen by its label, and the cookie keeps it", async () => {
    open({}, <DensityPreference initial="compact" />);

    expect(screen.getByRole("radiogroup", { name: "Table density" })).toBeVisible();
    expect(screen.getByRole("radio", { name: "Compact" })).toBeChecked();
    await user.click(screen.getByText("Comfortable"));

    expect(screen.getByRole("radio", { name: "Comfortable" })).toBeChecked();
    expect(root.dataset.density).toBe("comfortable");
    expect(document.cookie).toBe("devboard_density=comfortable");
  });

  it("the menu, the tiles and another tab show the same choice", async () => {
    open(
      { theme: "light" },
      <>
        <ThemePreference initial="light" />
        <DensityPreference initial="compact" />
      </>,
    );

    act(() => otherTab().postMessage({ theme: "system", density: "comfortable" }));

    expect(await screen.findByRole("radio", { name: "System" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Comfortable" })).toBeChecked();
  });

  it("the HTML of the server already marks the choice, and hydrates without a complaint", async () => {
    const page = (
      <IntlProvider messages={CATALOGUE}>
        <ThemePreference initial="dark" />
        <DensityPreference initial="comfortable" />
      </IntlProvider>
    );
    root.dataset.theme = "dark";
    root.dataset.density = "comfortable";
    const container = document.createElement("div");
    container.innerHTML = renderToString(page);
    const checked = container.querySelectorAll('[role="radio"][aria-checked="true"]');
    expect([...checked].map((radio) => radio.getAttribute("value"))).toEqual([
      "dark",
      "comfortable",
    ]);

    const complain = vi.fn();
    const mounted = hydrateRoot(container, page, { onRecoverableError: complain });
    await act(async () => {});

    expect(complain).not.toHaveBeenCalled();
    act(() => mounted.unmount());
  });

  it("has no axe violation and keeps the focus style", async () => {
    const { container } = open(
      {},
      <>
        <ThemePreference initial="system" />
        <DensityPreference initial="compact" />
      </>,
    );

    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });
});
