import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { leaveOwnerPages } from "@/lib/leave-owner-pages";
import { callApi } from "@/platform/http/client";
import { SettingsNav } from "../settings/settings-nav";
import { CommandPalette } from "./command-palette";

vi.mock("@/platform/http/client", { spy: true });
vi.mock("@/lib/leave-owner-pages");
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push }) }));

beforeEach(() => {
  push.mockReset();
  document.documentElement.className = "";
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.mocked(callApi).mockResolvedValue({
    data: [],
    meta: { serverTime: "2026-12-29T06:00:00.000Z", total: 0, nextCursor: null },
  });
});

async function open() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CommandPalette />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search apps and actions" }));
  await screen.findByRole("group", { name: "Go to" });
}
const names = (group: string) =>
  within(screen.getByRole("group", { name: group }))
    .getAllByRole("option")
    .map((option) => option.textContent);
const choose = (name: string) => fireEvent.click(screen.getByRole("option", { name }));

it("goes to the screens of the navigation and to every section of the settings", async () => {
  const { settings } = CATALOGUE;
  const nav = render(
    <IntlProvider messages={{ settings }}>
      <SettingsNav />
    </IntlProvider>,
  );
  const sections = screen
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")] as const);
  nav.unmount();

  await open();
  expect(names("Go to")).toEqual([
    "Overview",
    "Inbox",
    ...sections.map(([name]) => `Settings › ${name}`),
  ]);
  const [name, href] = sections.at(-1) ?? [];
  choose(`Settings › ${name}`);
  await waitFor(() => expect(push).toHaveBeenCalledWith(href));
});

it("has only actions that work now", async () => {
  await open();
  expect(names("Actions")).toEqual(["Toggle theme", "Sign out"]);
});

it("changes between light and dark, from what the page shows", async () => {
  await open();
  choose("Toggle theme");
  await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
  expect(document.documentElement.dataset.theme).toBe("dark");
  fireEvent.click(screen.getByRole("button", { name: "Search apps and actions" }));
  fireEvent.click(await screen.findByRole("option", { name: "Toggle theme" }));
  await waitFor(() => expect(document.documentElement).not.toHaveClass("dark"));
  expect(document.documentElement.dataset.theme).toBe("light");
});

it("signs the owner out", async () => {
  await open();
  choose("Sign out");
  await waitFor(() => expect(leaveOwnerPages).toHaveBeenCalledWith("/sign-in"));
  expect(callApi).toHaveBeenCalledWith("delete", "/api/v1/session");
});
