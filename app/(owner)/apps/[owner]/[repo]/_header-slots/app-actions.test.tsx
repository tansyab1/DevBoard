import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { toast, Toaster } from "@/components/ui/sonner";
import { appOf } from "@/features/portfolio/ui/overview-table/apps.fixture";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { callApi, NoAnswerError } from "@/platform/http/client";
import { AppActions } from "./app-actions";

const router = vi.hoisted(() => ({ replace: vi.fn<(path: string) => void>() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/platform/http/client", { spy: true });

const { appActions, common } = CATALOGUE;
const APP = appOf(1);

/** S3, and S2 after `replace("/")`. */
function Pages() {
  const [path, setPath] = useState("/apps/octo/app-1");
  router.replace.mockImplementation(setPath);
  return (
    <main tabIndex={-1}>
      {path === "/" && <h1>Overview</h1>}
      {path === "/apps/octo/app-1" && <AppActions app={APP} />}
      <button type="button" onClick={() => setPath("/inbox")}>
        another page
      </button>
      {path === "/inbox" && <h1>Inbox</h1>}
    </main>
  );
}
function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IntlProvider messages={{ appActions, common }}>
        <Pages />
        <Toaster label="Notifications" closeLabel="Close" />
      </IntlProvider>
    </QueryClientProvider>,
  );
}
async function hide() {
  const trigger = screen.getByRole("button", { name: "Actions for octo/app-1" });
  act(() => trigger.focus());
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Hide app" }));
}

beforeEach(() => {
  router.replace.mockReset();
  vi.mocked(callApi).mockResolvedValue({ data: APP, meta: { serverTime: "" } });
  return async () => {
    toast.dismiss();
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  };
});

it("Hide app goes to S2 with the focus on its heading, and Undo can follow there", async () => {
  show();
  await hide();

  await waitFor(() => expect(screen.getByRole("heading", { name: "Overview" })).toHaveFocus());
  expect(router.replace.mock.calls).toEqual([["/"]]);
  expect(vi.mocked(callApi).mock.calls[0]?.slice(0, 3)).toMatchObject([
    "patch",
    "/api/v1/apps/{appId}",
    { path: { appId: "id-1" }, body: { visibility: "hidden" } },
  ]);
  expect(
    await screen.findByText("octo/app-1 hidden. It won't sync until you unhide it."),
  ).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("octo/app-1 restored.")).toBeVisible();
});

it("a hide that fails says so on S2, with Retry", async () => {
  vi.mocked(callApi).mockRejectedValue(new NoAnswerError());
  show();
  await hide();

  expect(await screen.findByText("Couldn't hide octo/app-1.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
});

it("leaving the page in another way does not move the focus", () => {
  show();
  const other = screen.getByRole("button", { name: "another page" });
  other.focus();
  fireEvent.click(other);

  expect(screen.getByRole("heading", { name: "Inbox" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Actions for octo/app-1" })).toBeNull();
  expect(other).toHaveFocus();
});

it("has no Refresh, because the header has the button", async () => {
  show();
  fireEvent.keyDown(screen.getByRole("button", { name: "Actions for octo/app-1" }), {
    key: "Enter",
  });
  expect(await screen.findByRole("menuitem", { name: "Hide app" })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "Refresh app" })).toBeNull();
});
