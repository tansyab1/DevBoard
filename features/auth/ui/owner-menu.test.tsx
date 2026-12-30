import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { OwnerMenu, type OwnerMenuProps } from "./owner-menu";

const mocks = vi.hoisted(() => ({
  signOut: vi.fn<() => Promise<void>>(),
  isPending: vi.fn<() => boolean>(),
  reloadWhenRestored: vi.fn<() => () => void>(),
}));
vi.mock("./sign-out", () => ({
  useSignOut: () => ({ signOut: mocks.signOut, isPending: mocks.isPending() }),
}));
vi.mock("@/lib/leave-owner-pages", () => ({ reloadWhenRestored: mocks.reloadWhenRestored }));

const OWNER: OwnerMenuProps = {
  login: "ada-l",
  displayName: "Ada Lovelace",
  avatarUrl: "https://avatars.githubusercontent.com/u/77?v=4",
};
const menu = (owner: Partial<OwnerMenuProps> = {}) => (
  <IntlProvider messages={CATALOGUE}>
    <OwnerMenu {...OWNER} {...owner} />
  </IntlProvider>
);
const trigger = () => screen.getByRole("button", { name: "Account menu for @ada-l" });

beforeEach(() => {
  mocks.signOut.mockResolvedValue();
  mocks.isPending.mockReturnValue(false);
});

describe.each(THEMES)("OwnerMenu in the %s theme", (theme) => {
  it("has no axe violations, closed and open", async () => {
    renderInTheme(theme, menu());
    // The initials are hidden from the name, so the visible text cannot contradict it.
    await expectNoAxeViolations(document.body);

    await userEvent.click(trigger());
    await screen.findByRole("menu");
    await expectNoAxeViolations(document.body);
    expect(focusOverrides(document.body)).toEqual([]);
  });
});

describe("OwnerMenu", () => {
  it("shows the picture in twice its size, and initials behind it", () => {
    render(menu());

    const picture = trigger().querySelector("img");
    expect(picture).toHaveAttribute("src", "https://avatars.githubusercontent.com/u/77?v=4&s=64");
    expect(within(trigger()).getByText("AL")).toHaveAttribute("aria-hidden", "true");
  });

  it("without a picture or a name it shows the initials of the login", () => {
    render(menu({ avatarUrl: null, displayName: null }));

    expect(trigger().querySelector("img")).toBeNull();
    expect(trigger()).toHaveTextContent("AL");
  });

  it("names the account, and shows a strange name as text", async () => {
    const displayName = '<img src=x onerror="alert(1)">';
    render(menu({ displayName }));
    await userEvent.click(trigger());

    const account = await screen.findByRole("group", { name: `${displayName} @ada-l` });
    expect(within(account).getByText(displayName)).toBeVisible();
    expect(account.querySelector("img")).toBeNull();
  });

  it("keeps the direction of a name to itself, so that it cannot turn the login around", async () => {
    const displayName = "\u202Eecalevol";
    render(menu({ displayName }));
    await userEvent.click(trigger());

    const account = await screen.findByRole("group", { name: /@ada-l$/ });
    expect(account.querySelector("bdi")?.textContent).toBe(displayName);
  });

  it("without a name it shows the login once", async () => {
    render(menu({ displayName: null }));
    await userEvent.click(trigger());

    expect(await screen.findByRole("group", { name: "@ada-l" })).toBeVisible();
  });

  it("signs out with the keyboard, and the focus is on the button afterwards", async () => {
    render(menu());
    await userEvent.tab();
    expect(trigger()).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    expect(await screen.findByRole("menuitem", { name: "Sign out" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    expect(mocks.signOut).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(trigger()).toHaveFocus();
  });

  it("Escape closes it without signing out, and returns the focus", async () => {
    render(menu());
    await userEvent.click(trigger());
    await screen.findByRole("menu");
    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(trigger()).toHaveFocus();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("while the owner is being signed out, the item says so and does nothing", async () => {
    mocks.isPending.mockReturnValue(true);
    render(menu());
    await userEvent.click(trigger());

    const item = await screen.findByRole("menuitem", { name: "Signing out…" });
    expect(item).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(item, { pointerEventsCheck: 0 });
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("watches for a page that comes back from the cache for as long as it is there", () => {
    const stop = vi.fn();
    mocks.reloadWhenRestored.mockReturnValue(stop);
    render(menu());
    expect(mocks.reloadWhenRestored).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();

    cleanup();
    expect(stop).toHaveBeenCalledOnce();
  });
});
