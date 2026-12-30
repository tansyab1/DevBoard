import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { appOf } from "@/features/portfolio/ui/overview-table/apps.fixture";
import { useHideApp } from "@/features/portfolio/ui/use-hide-app";
import { VISIBILITY, type VisibilityChange } from "@/features/portfolio/ui/visibility-changes";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { callApi } from "@/platform/http/client";
import { HiddenGuard } from "./hidden-guard";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/platform/http/client", { spy: true });

const app = appOf(1);
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient();
  refresh.mockReset();
});

/** A request of this browser that still runs. */
function change(visibility: VisibilityChange["visibility"], of = app) {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const mutation = client.getMutationCache().build<void, Error, VisibilityChange, unknown>(client, {
    mutationKey: VISIBILITY,
    networkMode: "always",
    mutationFn: () => promise,
  });
  const done = mutation.execute({ app: of, visibility, before: [] }).catch(() => undefined);
  const end = (settle: () => void) => act(async () => (settle(), await done));
  return { work: () => end(resolve), fail: () => end(() => reject(new Error("no"))) };
}
const APP_PAGE = <h1>the app</h1>;
const page = (children: ReactNode = APP_PAGE) => (
  <QueryClientProvider client={client}>
    <HiddenGuard owner={app.owner.toUpperCase()} repo={app.name.toUpperCase()}>
      {children}
    </HiddenGuard>
  </QueryClientProvider>
);
const shown = () => screen.queryByText("the app") !== null;

it("shows an app that nobody has hidden, and one after another app was hidden", async () => {
  await change("hidden", appOf(2)).work();
  render(page());
  expect(shown()).toBe(true);
  expect(refresh).not.toHaveBeenCalled();
});

it("a page that comes back from the cache after a hide shows nothing, and asks the server", async () => {
  await change("hidden").work();
  render(page());
  expect(shown()).toBe(false);
  expect(refresh).toHaveBeenCalledOnce();
});

it("while the hide runs it shows nothing, and asks when the server knows of it", async () => {
  const hide = change("hidden");
  render(page());
  expect(shown()).toBe(false);
  expect(refresh).not.toHaveBeenCalled();
  await hide.work();
  expect(refresh).toHaveBeenCalledOnce();
});

it("shows the app again if the hide fails, or after Undo", async () => {
  const hide = change("hidden");
  render(page());
  await hide.fail();
  expect(shown()).toBe(true);

  await change("hidden").work();
  await change("visible").work();
  render(page(<h1>once more</h1>));
  expect(screen.getByText("once more")).toBeVisible();
  expect(refresh).not.toHaveBeenCalled();
});

it("keeps the page from which an app is being hidden, until the overview is there", async () => {
  render(page());
  let hide!: ReturnType<typeof change>;
  act(() => {
    hide = change("hidden");
  });
  expect(shown()).toBe(true);
  await hide.work();
  expect(shown()).toBe(true);
  expect(refresh).not.toHaveBeenCalled();
});

it("shows what the server says after it was asked", async () => {
  await change("hidden").work();
  const { rerender } = render(page());
  expect(shown()).toBe(false);
  rerender(page(<h1>404</h1>));
  expect(screen.getByText("404")).toBeVisible();
  expect(refresh).toHaveBeenCalledOnce();
});

it("remembers a hide of this browser for as long as the page is open", async () => {
  vi.useFakeTimers();
  try {
    const meta = { serverTime: "2026-12-29T06:00:00.000Z" };
    vi.mocked(callApi).mockResolvedValue({ data: {}, meta });
    const { appActions, common } = CATALOGUE;
    const { result, unmount } = renderHook(useHideApp, {
      wrapper: ({ children }) => (
        <IntlProvider messages={{ appActions, common }}>
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        </IntlProvider>
      ),
    });
    act(() => result.current(app));
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(24 * 3_600_000));

    render(page());
    expect(shown()).toBe(false);
    expect(refresh).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
