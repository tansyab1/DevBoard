import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster, toast } from "@/components/ui/sonner";
import { appOf } from "@/features/portfolio/ui/overview-table/apps.fixture";
import type { OverviewApp } from "@/features/portfolio/ui/overview-table/view";
import { VISIBILITY } from "@/features/portfolio/ui/visibility-changes";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { ApiError, callApi } from "@/platform/http/client";
import { renderInTheme } from "@/tests/helpers/theme";
import { Apps } from "./apps";
import type { HiddenFacts } from "./use-hidden-apps";

vi.mock("@/platform/http/client", { spy: true });
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const { appActions, common, problem, settings, status } = CATALOGUE;
const START = Date.parse("2026-12-29T06:00:00Z");
const FACTS: HiddenFacts = {
  "id-3": { hiddenAt: "2026-12-03T06:00:00.000Z", repositoryId: "333" },
  "id-4": { hiddenAt: "2026-12-04T06:00:00.000Z", repositoryId: "444" },
};

/** Two visible apps and two hidden ones. Each request but the lists waits for its turn in `gates`. */
const server = {
  apps: [] as OverviewApp[],
  purged: [] as string[],
  seconds: 0,
  gates: [] as Promise<unknown>[],
  listGates: [] as Promise<unknown>[],
  failures: [] as Error[],
};
const setVisibility = (id: string, visibility: OverviewApp["visibility"]) => {
  server.apps = server.apps.map((app) => (app.id === id ? { ...app, visibility } : app));
};
const now = () => new Date(START + server.seconds++ * 1_000).toISOString();
const requests = (method: string) =>
  vi.mocked(callApi).mock.calls.filter(([one]) => one === method);

async function answer(method: string, path: string, input: never): Promise<unknown> {
  await Promise.resolve();
  if (method === "get" && path === "/api/v1/apps") {
    const { visibility = "visible", cursor } = (input as { query: Record<string, string> }).query;
    const found = server.apps.filter((app) => app.visibility === visibility);
    const serverTime = now();
    if (visibility === "hidden") await server.listGates.shift();
    // One on each page.
    const place = Number(cursor ?? 0);
    const nextCursor = place + 1 < found.length ? String(place + 1) : null;
    return {
      data: found.slice(place, place + 1),
      meta: { serverTime, total: found.length, nextCursor },
    };
  }
  if (method === "get") {
    const data = server.purged.map((githubRepoId) => ({ githubRepoId }));
    return { data, meta: { nextCursor: null } };
  }
  await server.gates.shift();
  const failure = server.failures.shift();
  if (failure) throw failure;
  const { appId } = (input as { path: { appId: string } }).path;
  if (method === "patch") {
    setVisibility(appId, (input as { body: { visibility: "visible" } }).body.visibility);
    return { data: {}, meta: { serverTime: now() } };
  }
  server.apps = server.apps.filter(({ id }) => id !== appId);
  server.purged = [...server.purged, FACTS[appId]?.repositoryId ?? "0"];
  return undefined;
}

let client: QueryClient;
beforeEach(() => {
  router.refresh.mockReset();
  Object.assign(server, { purged: [], seconds: 0, gates: [], listGates: [], failures: [] });
  server.apps = [1, 2, 3, 4].map((number) =>
    appOf(number, { visibility: number > 2 ? "hidden" : "visible" }),
  );
  vi.mocked(callApi)
    .mockReset()
    .mockImplementation(answer as never);
});
afterEach(async () => {
  toast.dismiss();
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
});

async function open(facts = FACTS) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (
    <QueryClientProvider client={client}>
      <IntlProvider messages={{ appActions, common, problem, settings, status }}>
        <ServerClockProvider serverTime={new Date(START).toISOString()}>
          <Apps facts={facts} />
          <Toaster label="Notifications" closeLabel="Close" />
        </ServerClockProvider>
      </IntlProvider>
    </QueryClientProvider>
  );
  await act(() => Promise.resolve(renderInTheme("light", page)));
  await waitFor(() => expect(document.querySelector("[role=group][aria-busy=true]")).toBeNull());
}
const button = (name: string) => screen.getByRole("button", { name });
const rows = () => screen.getAllByRole("rowheader").map((row) => row.textContent);
/** A request that ends when the test says so. */
function gate(): () => Promise<void> {
  let end = () => {};
  server.gates.push(new Promise<void>((resolve) => (end = resolve)));
  return () => act(() => Promise.resolve(end()));
}
const START_ROWS = [
  ...["octo/app-1", "octo/app-2"],
  ...["octo/app-3Hidden 3 Dec 2026", "octo/app-4Hidden 4 Dec 2026"],
];

it("shows both lists with every page of them", async () => {
  await open();
  expect(rows()).toEqual(START_ROWS);
  expect(router.refresh).not.toHaveBeenCalled();
});

describe("Hide", () => {
  it("moves the row at once, with the message and the Undo of the overview", async () => {
    await open();
    const end = gate();
    fireEvent.click(button("Hide octo/app-1"));
    await waitFor(() =>
      expect(rows()).toEqual(["octo/app-2", ...START_ROWS.slice(2), "octo/app-1"]),
    );
    expect(button("Hide octo/app-2")).toHaveFocus();
    expect(screen.getByText("octo/app-1 hidden. It won't sync until you unhide it.")).toBeVisible();

    await end();
    await waitFor(() => expect(rows()).toContain("octo/app-1Hidden 29 Dec 2026"));
    // The app page in the cache of the router listens to this key.
    expect(client.getMutationCache().findAll({ mutationKey: VISIBILITY })).toHaveLength(1);
    // For the ID that a purge leaves.
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());

    fireEvent.click(button("Undo"));
    await waitFor(() => expect(button("Hide octo/app-1")).toHaveFocus());
    expect(rows()).toEqual(START_ROWS);
    expect(screen.getByText("octo/app-1 restored.")).toBeInTheDocument();
  });

  it("takes the row back if it fails", async () => {
    server.failures = [new ApiError("internal_error", 500, "id", [], undefined)];
    await open();
    fireEvent.click(button("Hide octo/app-1"));
    await screen.findByText("Couldn't hide octo/app-1.");
    await waitFor(() => expect(rows()).toEqual(START_ROWS));
  });
});

describe("a list that is newer than what this tab has done", () => {
  it("takes away an app that was hidden here and purged elsewhere", async () => {
    await open();
    fireEvent.click(button("Hide octo/app-1"));
    await waitFor(() => expect(rows()).toContain("octo/app-1Hidden 29 Dec 2026"));
    server.apps = server.apps.filter(({ id }) => id !== "id-1");
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(rows()).toEqual(["octo/app-2", ...START_ROWS.slice(2)]));
  });

  it("the date is that of the last time, not that of the page", async () => {
    await open();
    fireEvent.click(button("Unhide octo/app-3"));
    fireEvent.click(await screen.findByRole("button", { name: "Hide octo/app-3" }));
    await waitFor(() => expect(rows()).toContain("octo/app-3Hidden 29 Dec 2026"));
  });
});

describe("Unhide", () => {
  it("takes the row away at once, says that it syncs, and moves the focus on", async () => {
    await open();
    const end = gate();
    fireEvent.click(button("Unhide octo/app-3"));
    await waitFor(() => expect(rows()).toEqual([...START_ROWS.slice(0, 2), START_ROWS[3]]));
    expect(button("Unhide octo/app-4")).toHaveFocus();
    expect(screen.getByText("octo/app-3 restored. Syncing now.")).toBeVisible();
    await end();
    await waitFor(() => expect(rows()).toContain("octo/app-3"));
    expect(requests("patch")).toMatchObject([
      [
        "patch",
        "/api/v1/apps/{appId}",
        { path: { appId: "id-3" }, body: { visibility: "visible" } },
      ],
    ]);
    expect(button("Unhide octo/app-4")).toHaveFocus();
    expect(client.getMutationCache().findAll({ mutationKey: VISIBILITY })).toHaveLength(1);
  });

  it("a list that was read before does not bring the row back", async () => {
    await open();
    let endList = () => {};
    server.listGates = [new Promise<void>((resolve) => (endList = resolve))];
    void client.invalidateQueries({ queryKey: ["apps", "hidden"] });
    await waitFor(() => expect(server.listGates).toEqual([]));
    fireEvent.click(button("Unhide octo/app-3"));
    await waitFor(() => expect(rows()).toContain("octo/app-3"));
    await act(() => Promise.resolve(endList()));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(rows()).not.toContain(START_ROWS[2]);
  });

  it("the row stays away between the answer and the new list", async () => {
    await open();
    let endList = () => {};
    server.listGates = [new Promise<void>((resolve) => (endList = resolve))];
    fireEvent.click(button("Unhide octo/app-3"));
    await waitFor(() => expect(server.listGates).toEqual([]));
    expect(rows()).not.toContain(START_ROWS[2]);
    await act(() => Promise.resolve(endList()));
    await waitFor(() => expect(rows()).not.toContain(START_ROWS[2]));
  });

  it("brings the row back if it fails, and Retry says the same as before", async () => {
    server.failures = [new ApiError("internal_error", 500, "id", [], undefined)];
    await open();
    fireEvent.click(button("Unhide octo/app-3"));
    await screen.findByText("Couldn't unhide octo/app-3.");
    await waitFor(() => expect(rows()).toEqual(START_ROWS));
    fireEvent.click(button("Retry"));
    await screen.findByText("octo/app-3 restored. Syncing now.");
    await waitFor(() => expect(rows()).toContain("octo/app-3"));
  });
});

describe("a purge", () => {
  const purge = async (name: string) => {
    fireEvent.click(button(`Purge data for ${name}…`));
    fireEvent.click(await screen.findByRole("button", { name: "Purge data" }));
  };

  it("turns the row into that of its repository, and says so", async () => {
    await open();
    await purge("octo/app-3");
    await screen.findByText("Data purged for octo/app-3.");
    await waitFor(() => expect(button("Unhide and re-import repository 333")).toHaveFocus());
    expect(rows()).toEqual([
      ...[START_ROWS[0], START_ROWS[1], START_ROWS[3]],
      "Purged repository · ID 333Purged",
    ]);
    expect(requests("post")).toHaveLength(1);
  });

  it("a list that was read before does not bring the app back", async () => {
    await open();
    let endList = () => {};
    server.listGates = [new Promise<void>((resolve) => (endList = resolve))];
    void client.invalidateQueries({ queryKey: ["apps", "hidden"] });
    await waitFor(() => expect(server.listGates).toEqual([]));
    await purge("octo/app-3");
    await screen.findByText("Data purged for octo/app-3.");
    await act(() => Promise.resolve(endList()));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(rows()).not.toContain(START_ROWS[2]);
  });

  it("the row goes before the new list is there", async () => {
    await open();
    let endList = () => {};
    server.listGates = [new Promise<void>((resolve) => (endList = resolve))];
    await purge("octo/app-3");
    await screen.findByText("Data purged for octo/app-3.");
    await waitFor(() => expect(server.listGates).toEqual([]));
    expect(rows()).not.toContain(START_ROWS[2]);
    await act(() => Promise.resolve(endList()));
  });

  it("of an app that another tab has made visible shows it in its list", async () => {
    await open();
    setVisibility("id-3", "visible");
    server.failures = [new ApiError("app_visible", 409, "id", [], undefined)];
    await purge("octo/app-3");
    await screen.findByText(settings.purgeDialog.visibleAgain);
    expect(screen.queryByText("Data purged for octo/app-3.")).toBeNull();
    fireEvent.click(button("Close"));
    await waitFor(() => expect(button("Hide octo/app-3")).toBeVisible());
  });
});

it("asks the page once for the dates of apps that another tab has hidden", async () => {
  const { "id-3": known } = FACTS;
  await open(known ? { "id-3": known } : {});
  expect(rows()).toEqual([...START_ROWS.slice(0, 3), "octo/app-4"]);
  await act(() => client.invalidateQueries());
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(router.refresh).toHaveBeenCalledOnce();
});

it("says which list could not be read, and reads it again", async () => {
  vi.mocked(callApi).mockRejectedValue(new ApiError("internal_error", 500, "id", [], undefined));
  await open();
  await waitFor(() => expect(screen.getAllByText("Couldn't load the apps.")).toHaveLength(2));
  vi.mocked(callApi).mockImplementation(answer as never);
  for (const retry of screen.getAllByRole("button", { name: "Retry" })) fireEvent.click(retry);
  await waitFor(() => expect(rows()).toEqual(START_ROWS));
});
