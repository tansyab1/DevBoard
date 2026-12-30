import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import AccountPage, { generateMetadata as accountMetadata } from "./account/page";
import AppearancePage, { generateMetadata as appearanceMetadata } from "./appearance/page";
import AppsPage, { generateMetadata as appsMetadata } from "./apps/page";
import SettingsLayout from "./layout";
import SettingsPage from "./page";
import SyncPage, { generateMetadata as syncMetadata } from "./sync/page";

const mocks = vi.hoisted(() => ({
  requireOwnerPage: vi.fn<() => Promise<void>>(),
  cookie: vi.fn<(name: string) => { value: string } | undefined>(),
  path: vi.fn<() => string>(),
}));
vi.mock("@/features/auth/infrastructure/owner-page", () => ({
  requireOwnerPage: mocks.requireOwnerPage,
}));
vi.mock("next/headers", () => ({ cookies: () => Promise.resolve({ get: mocks.cookie }) }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePathname: mocks.path,
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("./apps/read-hidden-facts", () => ({ readHiddenFacts: () => Promise.resolve({}) }));

const REFUSED = new Error("no session");

beforeEach(() => {
  mocks.requireOwnerPage.mockReset().mockResolvedValue();
  mocks.cookie.mockReset();
  mocks.path.mockReturnValue("/settings/sync");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
});

async function open(page: ReactNode, path: string) {
  mocks.path.mockReturnValue(path);
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ServerClockProvider serverTime="2026-12-23T06:05:00Z">
        {await SettingsLayout({ children: page })}
      </ServerClockProvider>
    </QueryClientProvider>,
  );
}

const PAGES = [
  ["Sync", "/settings/sync", SyncPage, syncMetadata],
  ["Apps", "/settings/apps", AppsPage, appsMetadata],
  ["Appearance", "/settings/appearance", AppearancePage, appearanceMetadata],
  ["Account", "/settings/account", AccountPage, accountMetadata],
] as const;

describe.each(PAGES)("%s", (name, path, Page, generateMetadata) => {
  it("has its title, its headings and its place in the navigation", async () => {
    const { container } = await open(await Page(), path);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Settings$/);
    expect(screen.getAllByRole("heading", { level: 2 }).map((one) => one.textContent)).toEqual([
      name,
    ]);
    const links = screen.getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual(
      PAGES.map(([label, href]) => [label, href]),
    );
    const open_ = links.filter((link) => link.getAttribute("aria-current") === "page");
    expect(open_.map(({ textContent }) => textContent)).toEqual([name]);
    // Not by colour alone.
    expect(open_[0]).toHaveClass("font-semibold");
    expect(screen.getByRole("navigation", { name: "Settings" })).toContainElement(links[0] ?? null);
    expect(await generateMetadata()).toEqual({ title: `${name} · Settings` });
    await expectNoAxeViolations(container);
  });

  it("checks the session before anything else", async () => {
    mocks.requireOwnerPage.mockRejectedValue(REFUSED);

    await expect(Page()).rejects.toBe(REFUSED);
    await expect(generateMetadata()).rejects.toBe(REFUSED);
    expect(mocks.cookie).not.toHaveBeenCalled();
  });
});

it("the layout checks the session itself", async () => {
  mocks.requireOwnerPage.mockRejectedValue(REFUSED);

  await expect(SettingsLayout({ children: null })).rejects.toBe(REFUSED);
});

it("/settings leads to its first page, after the check", async () => {
  await expect(SettingsPage()).rejects.toMatchObject({
    digest: expect.stringMatching(/^NEXT_REDIRECT;replace;\/settings\/sync;/) as string,
  });

  mocks.requireOwnerPage.mockRejectedValue(REFUSED);
  await expect(SettingsPage()).rejects.toBe(REFUSED);
});

it("Appearance shows the stored choices", async () => {
  mocks.cookie.mockImplementation((name) =>
    name === "__Host-devboard_theme"
      ? { value: "dark" }
      : name === "__Host-devboard_density"
        ? { value: "comfortable" }
        : undefined,
  );

  await open(await AppearancePage(), "/settings/appearance");

  expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Comfortable" })).toBeChecked();
  expect(screen.queryByRole("switch")).toBeNull();
});
