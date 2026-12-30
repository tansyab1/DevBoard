import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Freshness } from "./freshness";

const NOW = "2026-12-23T06:06:00.000Z";
const FRESH = { state: "fresh", lastSyncedAt: "2026-12-23T06:02:00.000Z", errorCode: null };
const NEVER = { state: "never", lastSyncedAt: null, errorCode: null };
const IMPORT = { id: "run-1", kind: "import", total: 100, finished: 37 };

let isPhone: boolean;
const statusIs = (global: object, activeRun: object | null = null) =>
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((address) =>
      Promise.resolve(
        (address as string).includes("/sync-status")
          ? Response.json({
              data: { global, appsInError: 0, activeRun, apps: [] },
              meta: { serverTime: NOW, nextCursor: null, total: 0 },
            })
          : new Response(null, { status: 502 }),
      ),
    ),
  );

beforeEach(() => {
  isPhone = false;
  vi.stubGlobal("matchMedia", () => ({
    matches: isPhone,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const show = (onOpen?: () => void, theme: (typeof THEMES)[number] = "light") =>
  renderInTheme(
    theme,
    <IntlProvider messages={{ sync: CATALOGUE.sync, time: CATALOGUE.time }}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ServerClockProvider serverTime={NOW}>
          <Freshness {...(onOpen && { onOpen })} />
        </ServerClockProvider>
      </QueryClientProvider>
    </IntlProvider>,
  );

describe("the freshness in the top bar", () => {
  it("is a placeholder until the first answer", () => {
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const { container } = show();

    expect(container.querySelector('[aria-busy="true"] [data-slot="skeleton"]')).not.toBeNull();
    expect(container).toHaveTextContent(/^$/);
  });

  it("is plain text as long as nothing can open the sync center", async () => {
    statusIs(FRESH);
    show();

    expect(await screen.findByText("Synced 4 min ago")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens the sync center, also if the status cannot be read", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(null, { status: 502 })));
    const onOpen = vi.fn();
    show(onOpen);

    await userEvent.click(await screen.findByRole("button", { name: "Sync status unavailable" }));

    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("is an icon with a name below 768 px", async () => {
    isPhone = true;
    statusIs(FRESH);
    show(vi.fn());

    expect(await screen.findByRole("button", { name: "Synced 4 min ago" })).toHaveTextContent(/^$/);
  });

  it.each([
    ["a phone", true],
    ["a wide window", false],
  ])("reads Importing 37 of 100 at every width while an import runs: %s", async (_name, phone) => {
    isPhone = phone;
    statusIs(NEVER, IMPORT);
    show(vi.fn());

    expect(await screen.findByRole("button")).toHaveTextContent("Importing 37 of 100");
  });

  it.each(THEMES)("has no axe violations (%s)", async (theme) => {
    statusIs(FRESH);
    const { container } = show(vi.fn(), theme);
    await waitFor(() => expect(screen.getByRole("button")).toBeVisible());

    await expectNoAxeViolations(container);
  });
});
