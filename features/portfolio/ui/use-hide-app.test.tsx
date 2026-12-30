import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { startTransition } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast, Toaster } from "@/components/ui/sonner";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { ApiError, callApi, NoAnswerError } from "@/platform/http/client";
import { renderInTheme } from "@/tests/helpers/theme";
import { appOf, appsOf, NOW } from "./overview-table/apps.fixture";
import type { AppList } from "./overview-table/app-list";
import { Overview } from "./overview-table/overview";
import type { OverviewApp } from "./overview-table/view";
import { RowActions } from "./slots/row-actions";
import { Toolbar, type ToolbarProps } from "./slots/toolbar";
import { useHideApp } from "./use-hide-app";
import { APP_LIST } from "./visibility-changes";

vi.mock("@/platform/http/client", { spy: true });
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("./slots/toolbar", { spy: true });

const { overview, attention, appActions, status, common, sync, time } = CATALOGUE;
const MESSAGES = { overview, attention, appActions, status, common, sync, time };

/** A server with a list. Each `PATCH` waits for its turn in `gates`, if there is one. */
const server = {
  apps: [] as OverviewApp[],
  hidden: new Set<string>(),
  gates: [] as Promise<unknown>[],
  requests: [] as string[],
  lists: 0,
  listGates: [] as Promise<unknown>[],
  /** The time in the answers to `PATCH`. */
  changedAt: "",
};
const visible = () => server.apps.filter(({ id }) => !server.hidden.has(id));

beforeEach(() => {
  vi.mocked(Toolbar).mockReset();
  Object.assign(server, {
    hidden: new Set(),
    gates: [],
    requests: [],
    lists: 0,
    listGates: [],
    changedAt: "",
  });
  vi.mocked(callApi).mockImplementation((async (method: string, path: string, input: never) => {
    if (method === "patch") {
      const { path: at, body } = input as {
        path: { appId: string };
        body: { visibility: string };
      };
      server.requests.push(`${body.visibility} ${at.appId}`);
      await server.gates.shift();
      if (body.visibility === "hidden") server.hidden.add(at.appId);
      else server.hidden.delete(at.appId);
      return { data: {}, meta: { serverTime: server.changedAt } };
    }
    if (path === "/api/v1/apps") {
      server.lists += 1;
      const data = visible();
      await server.listGates.shift();
      const later = new Date(Date.parse(NOW) + server.lists * 1_000).toISOString();
      return { data, meta: { serverTime: later, total: data.length, nextCursor: null } };
    }
    return undefined;
  }) as never);
  return async () => {
    toast.dismiss();
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  };
});

async function show(apps = appsOf(4), onError?: (error: Error) => void) {
  server.apps = apps;
  const client = new QueryClient({
    mutationCache: new MutationCache({ onError }),
    defaultOptions: { queries: { retry: false } },
  });
  const first: Promise<AppList> = Promise.resolve({ apps, refresh: null, serverTime: NOW });
  const pageOf = (isOpen: boolean, initial = first) => (
    <QueryClientProvider client={client}>
      <IntlProvider messages={MESSAGES}>
        <ServerClockProvider serverTime={NOW}>
          <main>{isOpen && <Overview initial={initial} />}</main>
          <Toaster label="Notifications" closeLabel="Close" />
        </ServerClockProvider>
      </IntlProvider>
    </QueryClientProvider>
  );
  const shown = await act(async () => {
    const result = renderInTheme("light", pageOf(true));
    await first;
    return result;
  });
  return {
    client,
    setOpen: (isOpen: boolean) => shown.rerender(pageOf(isOpen)),
    visitAgain: async (list: AppList) => {
      const next = Promise.resolve(list);
      // As the router does it: the old page stays until the new one is there. In one `act` that is
      // awaited, because React can forget a page that suspends in another one.
      await act(async () => {
        startTransition(() => shown.rerender(pageOf(true, next)));
        await next;
      });
    },
  };
}

const names = () =>
  screen.queryAllByRole("rowheader").map((row) => /app-\d+/.exec(row.textContent)?.[0]);
const link = (name: string) => screen.getByRole("link", { name: new RegExp(`^${name} `) });
const heading = () => screen.getByRole("heading", { level: 1 });
const button = (name: string) =>
  screen.getAllByRole("button", { name, hidden: true }).at(-1) ?? document.body;
const HIDDEN = "octo/app-1 hidden. It won't sync until you unhide it.";

async function hide(name: string) {
  const trigger = screen.getByRole("button", { name: `Actions for octo/${name}` });
  act(() => trigger.focus());
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Hide app" }));
  await waitFor(() => expect(names()).not.toContain(name));
}
const press = (name: string) => act(() => Promise.resolve(void fireEvent.click(button(name))));
const gate = () => {
  const { promise, resolve, reject } = Promise.withResolvers<undefined>();
  server.gates.push(promise);
  return {
    open: () => act(() => Promise.resolve(resolve(undefined))),
    fail: (error: Error) => act(() => Promise.resolve(reject(error))),
  };
};
const refusal = (code: string, status = 500) =>
  new ApiError(code as never, status, "r", [], undefined);

describe("hiding", () => {
  it("leaves every list at once, with the counts, and before the server has answered", async () => {
    const { client } = await show();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { open } = gate();

    await hide("app-1");

    expect(names()).toEqual(["app-0", "app-2", "app-3"]);
    expect(screen.getByText("3 apps")).toBeVisible();
    expect(await screen.findByText(HIDDEN)).toBeVisible();
    expect(server.hidden.size).toBe(0);
    expect(invalidate).not.toHaveBeenCalled();

    await open();
    // Every other list too: the inbox, the search, the sync center.
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith());
    expect(server.requests).toEqual(["hidden id-1"]);
    expect(names()).toEqual(["app-0", "app-2", "app-3"]);
  });

  it.each([
    ["the next row", "app-1", "app-2"],
    ["the previous row after the last one", "app-3", "app-2"],
  ])("focus goes to %s", async (_place, hidden, focused) => {
    await show();
    await hide(hidden);
    await waitFor(() => expect(link(focused)).toHaveFocus());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(link(focused)).toHaveFocus();
  });

  it("focus goes to the heading when the last visible app is hidden", async () => {
    await show(appsOf(1));
    await hide("app-0");
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it("a list that was read before the hide does not bring the app back", async () => {
    const { client } = await show();
    const { open } = gate();
    await hide("app-1");

    await act(() => client.refetchQueries({ queryKey: ["apps"] }));
    expect(server.lists).toBe(1);
    expect(names()).not.toContain("app-1");

    // This one is still on its way when the server has hidden the app.
    const slow = Promise.withResolvers<undefined>();
    server.listGates.push(slow.promise);
    act(() => void client.refetchQueries({ queryKey: ["apps"] }));
    await open();
    await act(() => Promise.resolve(slow.resolve(undefined)));
    await waitFor(() => expect(server.lists).toBe(3));
    expect(names()).not.toContain("app-1");
  });

  it("a new visit while the hide runs does not bring the app back either", async () => {
    const { visitAgain } = await show();
    gate();
    await hide("app-1");

    const later = new Date(Date.parse(NOW) + 1_000).toISOString();
    await visitAgain({ apps: [...appsOf(4), appOf(8)], refresh: null, serverTime: later });

    await waitFor(() => expect(names()).toEqual(["app-0", "app-2", "app-3", "app-8"]));
  });

  it("a page that was read before the hide and comes after it does not bring the app back", async () => {
    const { client, setOpen, visitAgain } = await show();
    server.changedAt = new Date(Date.parse(NOW) + 2_000).toISOString();
    await hide("app-1");
    // On another page, which has no list.
    setOpen(false);
    client.removeQueries({ queryKey: APP_LIST });

    const before = new Date(Date.parse(NOW) + 1_000).toISOString();
    await visitAgain({ apps: appsOf(4), refresh: null, serverTime: before });

    await waitFor(() => expect(names()).toEqual(["app-0", "app-2", "app-3"]));
  });

  it("two hides in quick succession each have their own Undo", async () => {
    await show();
    const [first, second] = [gate(), gate()];
    await hide("app-1");
    await hide("app-2");
    expect(server.requests).toEqual(["hidden id-1", "hidden id-2"]);
    expect(names()).toEqual(["app-0", "app-3"]);

    await second.fail(refusal("internal"));
    await waitFor(() => expect(names()).toEqual(["app-0", "app-2", "app-3"]));
    await first.open();

    expect(await screen.findByText("Couldn't hide octo/app-2.")).toBeVisible();
    expect(screen.getByText(HIDDEN)).toBeInTheDocument();
    await waitFor(() => expect(names()).toEqual(["app-0", "app-2", "app-3"]));
  });
});

describe("a failure brings it back with Retry", () => {
  it("in its place, and Retry hides it", async () => {
    await show();
    const { fail } = gate();
    await hide("app-1");

    await fail(refusal("internal"));

    expect(await screen.findByText("Couldn't hide octo/app-1.")).toBeVisible();
    expect(names()).toEqual(["app-0", "app-1", "app-2", "app-3"]);
    await waitFor(() => expect(screen.queryByText(HIDDEN)).toBeNull());

    await press("Retry");
    expect(await screen.findByText(HIDDEN)).toBeVisible();
    // The old message would say the opposite.
    await waitFor(() => expect(screen.queryByText("Couldn't hide octo/app-1.")).toBeNull());
    await waitFor(() => expect(names()).toEqual(["app-0", "app-2", "app-3"]));
    expect(server.requests).toEqual(["hidden id-1", "hidden id-1"]);
  });

  it("without a connection it fails at once", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      await show();
      act(() => void window.dispatchEvent(new Event("offline")));
      const { fail } = gate();
      await hide("app-1");
      expect(server.requests).toHaveLength(1);
      await fail(new NoAnswerError("no answer"));
      expect(await screen.findByText("Couldn't hide octo/app-1.")).toBeVisible();
    } finally {
      online.mockRestore();
      act(() => void window.dispatchEvent(new Event("online")));
    }
  });

  it.each([
    ["only the answer was lost", new NoAnswerError("no answer")],
    ["the server failed after it was done", refusal("internal_error")],
    ["the server does not know", refusal("result_unknown", 503)],
  ])("if %s, the list tells the truth, and Undo comes back", async (_what, error) => {
    await show();
    const { fail } = gate();
    await hide("app-1");
    server.hidden.add("id-1");

    await fail(error);

    await waitFor(() => expect(screen.queryByText("Couldn't hide octo/app-1.")).toBeNull());
    expect(await screen.findByText(HIDDEN)).toBeVisible();
    expect(names()).not.toContain("app-1");
    await press("Undo");
    await waitFor(() => expect(names()).toContain("app-1"));
  });

  it.each([
    ["the list cannot load either", "list"],
    ["Retry is faster than the list", "retry"],
  ])("a lost answer stays a failure while %s", async (_what, kind) => {
    await show();
    const { fail } = gate();
    await hide("app-1");
    server.hidden.add("id-1");
    const list = Promise.withResolvers<undefined>();
    server.listGates.push(list.promise);
    await fail(new NoAnswerError("no answer"));
    expect(await screen.findByText("Couldn't hide octo/app-1.")).toBeVisible();

    if (kind === "list") {
      await act(() => Promise.resolve(list.reject(new NoAnswerError("no answer"))));
      expect(screen.getByText("Couldn't hide octo/app-1.")).toBeVisible();
      expect(names()).toContain("app-1");
    } else {
      gate();
      await press("Retry");
      await act(() => Promise.resolve(list.resolve(undefined)));
      // Only that of Retry, not a second one for the first request.
      await waitFor(() => expect(screen.getAllByText(HIDDEN)).toHaveLength(1));
      expect(server.requests).toHaveLength(2);
    }
  });

  it("without an answer the message stays if the list still has the app", async () => {
    await show();
    const { fail } = gate();
    await hide("app-1");
    await fail(new NoAnswerError("no answer"));

    await waitFor(() => expect(server.lists).toBe(1));
    await waitFor(() => expect(screen.queryByText(HIDDEN)).toBeNull());
    expect(screen.getByText("Couldn't hide octo/app-1.")).toBeVisible();
    expect(names()).toContain("app-1");
  });

  it("a Retry before the list has answered makes the messages from then on", async () => {
    await show();
    const [{ fail }, retry] = [gate(), gate()];
    const list = Promise.withResolvers<undefined>();
    server.listGates.push(list.promise);
    await hide("app-1");
    await fail(new NoAnswerError("no answer"));
    await screen.findByText("Couldn't hide octo/app-1.");
    const success = vi.spyOn(toast, "success");
    await press("Retry");
    await waitFor(() => expect(names()).not.toContain("app-1"));

    await act(() => Promise.resolve(list.resolve(undefined)));
    await waitFor(() => expect(server.lists).toBe(1));
    await retry.open();

    await waitFor(() => expect(server.lists).toBe(2));
    expect(success).toHaveBeenCalledOnce();
  });

  it("an app that is gone from the server was not hidden", async () => {
    await show();
    const { fail } = gate();
    await hide("app-1");
    server.apps = [appOf(0), appOf(2)];

    await fail(refusal("not_found", 404));

    await waitFor(() => expect(names()).toEqual(["app-0", "app-2"]));
    // A message that is replaced stays for 200 ms while it fades.
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(screen.getByText("Couldn't hide octo/app-1.")).toBeVisible();
  });

  it("without a session it says nothing, because the page is being left", async () => {
    const onError = vi.fn();
    await show(undefined, onError);
    const { fail } = gate();
    await hide("app-1");

    await fail(refusal("unauthenticated", 401));

    expect(onError).toHaveBeenCalled();
    expect(screen.queryByText("Couldn't hide octo/app-1.")).toBeNull();
    expect(server.lists).toBe(0);
  });
});

describe("Undo", () => {
  it("Undo for 10 seconds, then the message goes", async () => {
    await show();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await hide("app-1");
      await screen.findByText(HIDDEN);
      act(() => heading().focus());
      act(() => void vi.advanceTimersByTime(9_500));
      expect(button("Undo")).toBeVisible();
      act(() => void vi.advanceTimersByTime(750));
      await waitFor(() => expect(screen.queryByText(HIDDEN)).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it("the app is back in its place at once, says so, and has the focus", async () => {
    await show();
    await hide("app-1");
    await screen.findByText(HIDDEN);
    await waitFor(() => expect(server.lists).toBe(1));
    gate();

    await press("Undo");

    await waitFor(() => expect(names()).toEqual(["app-0", "app-1", "app-2", "app-3"]));
    expect(await screen.findByText("octo/app-1 restored.")).toBeVisible();
    await waitFor(() => expect(link("app-1")).toHaveFocus());
  });

  it("then the place is that of the server, also after other apps have changed", async () => {
    await show();
    server.apps = [appOf(3), appOf(9), appOf(1), appOf(0)];
    await hide("app-1");
    await waitFor(() => expect(names()).toEqual(["app-3", "app-9", "app-0"]));

    await press("Undo");

    await waitFor(() => expect(names()).toEqual(["app-3", "app-9", "app-1", "app-0"]));
  });

  it("goes on when the page goes away, and so does a hide", async () => {
    await show();
    await hide("app-1");
    await screen.findByText(HIDDEN);
    await press("Undo");
    await waitFor(() => expect(server.requests).toHaveLength(2));
    const requests = vi.mocked(callApi).mock.calls.filter(([method]) => method === "patch");
    expect(requests).toHaveLength(2);
    for (const [, , input] of requests) expect(input).toMatchObject({ keepalive: true });
  });

  it("waits for a slow hide, and never overtakes it", async () => {
    await show();
    const slow = gate();
    await hide("app-1");
    await screen.findByText(HIDDEN);
    await press("Undo");
    await waitFor(() => expect(names()).toContain("app-1"));
    expect(server.requests).toEqual(["hidden id-1"]);

    await slow.open();

    await waitFor(() => expect(server.requests).toEqual(["hidden id-1", "visible id-1"]));
    await waitFor(() => expect(server.lists).toBe(1));
    expect(server.hidden.size).toBe(0);
    expect(names()).toContain("app-1");
  });

  it("a hide that fails after Undo says nothing", async () => {
    await show();
    const slow = gate();
    await hide("app-1");
    await screen.findByText(HIDDEN);
    await press("Undo");

    await slow.fail(refusal("internal"));

    await waitFor(() => expect(server.requests).toHaveLength(2));
    await waitFor(() => expect(server.lists).toBe(1));
    expect(screen.queryByText(/^Couldn't/)).toBeNull();
    expect(names()).toContain("app-1");
  });

  it.each([
    ["does not answer", new NoAnswerError("no answer")],
    ["refuses it", refusal("internal")],
  ])(
    "if the hide before it fails too, the app stays, and the list decides: it %s",
    async (_what, error) => {
      await show();
      const [slow, undo] = [gate(), gate()];
      const list = Promise.withResolvers<undefined>();
      server.listGates.push(list.promise);
      await hide("app-1");
      await screen.findByText(HIDDEN);
      await press("Undo");
      await slow.fail(new NoAnswerError("no answer"));
      await undo.fail(error);

      expect(await screen.findByText("Couldn't unhide octo/app-1.")).toBeVisible();
      expect(names()).toContain("app-1");

      // The first one still fades.
      await waitFor(() => expect(screen.queryByText("octo/app-1 restored.")).toBeNull());
      await act(() => Promise.resolve(list.resolve(undefined)));
      // The server never hid it.
      expect(await screen.findByText("octo/app-1 restored.")).toBeVisible();
      expect(names()).toContain("app-1");
    },
  );

  it("if every request fails, the app stays, and the message does not say that it is restored", async () => {
    await show();
    const [slow, undo] = [gate(), gate()];
    const list = Promise.withResolvers<undefined>();
    server.listGates.push(list.promise);
    await hide("app-1");
    await screen.findByText(HIDDEN);
    await press("Undo");
    await slow.fail(new NoAnswerError("no answer"));
    await undo.fail(new NoAnswerError("no answer"));
    await act(() => Promise.resolve(list.reject(new NoAnswerError("no answer"))));
    // A message that is replaced stays for 200 ms while it fades.
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));

    expect(screen.getByText("Couldn't unhide octo/app-1.")).toBeVisible();
    expect(names()).toContain("app-1");
  });

  it("is sent when the page goes away while it still waits for the hide", async () => {
    await show();
    const slow = gate();
    await hide("app-1");
    await screen.findByText(HIDDEN);
    window.dispatchEvent(new Event("pagehide"));
    expect(vi.mocked(callApi).mock.calls.filter(([method]) => method === "patch")).toHaveLength(1);

    await press("Undo");
    window.dispatchEvent(new Event("pagehide"));

    expect(vi.mocked(callApi)).toHaveBeenLastCalledWith("patch", "/api/v1/apps/{appId}", {
      path: { appId: "id-1" },
      body: { visibility: "visible" },
      keepalive: true,
    });
    await slow.open();
    await waitFor(() => expect(server.lists).toBe(1));
    const calls = vi.mocked(callApi).mock.calls.length;
    window.dispatchEvent(new Event("pagehide"));
    expect(vi.mocked(callApi).mock.calls).toHaveLength(calls);
  });

  it("if it fails, the app is hidden again, with Retry", async () => {
    await show();
    await hide("app-1");
    await screen.findByText(HIDDEN);
    await waitFor(() => expect(server.lists).toBe(1));
    const { fail } = gate();
    // Not only when the list comes.
    const list = Promise.withResolvers<undefined>();
    server.listGates.push(list.promise);
    await press("Undo");
    await waitFor(() => expect(names()).toContain("app-1"));

    await fail(refusal("internal"));

    expect(await screen.findByText("Couldn't unhide octo/app-1.")).toBeVisible();
    await waitFor(() => expect(names()).not.toContain("app-1"));
    await act(() => Promise.resolve(list.resolve(undefined)));
    await press("Retry");
    await waitFor(() => expect(names()).toContain("app-1"));
  });

  it.each([
    ["leaves it out", (id: string) => (list: OverviewApp[]) => list.filter((app) => app.id !== id)],
    ["leaves out every app", () => () => []],
  ])("focuses the heading if a filter %s", async (_what, filterFor) => {
    await show();
    await hide("app-1");
    await screen.findByText(HIDDEN);
    const filter = filterFor("id-1");
    vi.mocked(Toolbar).mockImplementation(({ apps = [], children }: ToolbarProps) => {
      const rest = filter([...apps]);
      return rest.length > 0
        ? children({ apps: rest, sort: "name", areDescriptionsFull: false, layout: "table" })
        : null;
    });

    await press("Undo");

    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it("works on another page, and does not take the focus when the overview opens again", async () => {
    const { setOpen } = await show();
    await hide("app-1");
    await screen.findByText(HIDDEN);
    setOpen(false);

    await press("Undo");
    expect(await screen.findByText("octo/app-1 restored.")).toBeVisible();
    expect(server.requests).toEqual(["hidden id-1", "visible id-1"]);

    await act(() => Promise.resolve(setOpen(true)));
    expect(names()).toContain("app-1");
    expect(link("app-1")).not.toHaveFocus();
  });

  it("a restored app far down a long list gets its row and the focus", async () => {
    await import("./overview-table/row-window");
    await show(appsOf(200));
    await waitFor(() =>
      expect(document.querySelector("tbody")).toHaveAttribute("data-rows", "window"),
    );
    // The app before it goes far down, and it follows to a row that is not in the page.
    const [head, moved] = [appOf(0), appOf(1)];
    server.apps = appsOf(200).slice(2).toSpliced(120, 0, head, moved);
    await hide("app-1");
    await screen.findByText(HIDDEN);
    await waitFor(() => expect(names()[0]).toBe("app-2"));

    await press("Undo");

    await waitFor(() => expect(link("app-1")).toHaveFocus());
    await waitFor(() =>
      expect(link("app-1").closest("tr")).toHaveAttribute("aria-rowindex", "123"),
    );
    expect(link("app-1")).toHaveFocus();
  });

  it("hides an app outside the list too, and the heading takes the focus", async () => {
    renderInTheme(
      "light",
      <QueryClientProvider client={new QueryClient()}>
        <IntlProvider messages={MESSAGES}>
          <main>
            <h1>app-1</h1>
            <RowActions app={appOf(1)} facts={{ refreshingApps: new Set() }} />
          </main>
          <Toaster label="Notifications" closeLabel="Close" />
        </IntlProvider>
      </QueryClientProvider>,
    );

    await hide("app-1");

    expect(await screen.findByText(HIDDEN)).toBeVisible();
    expect(screen.getByRole("heading", { name: "app-1" })).toHaveFocus();
    expect(server.requests).toEqual(["hidden id-1"]);
  });
});

describe("a request that fails says only what the server has", () => {
  let hideApp: ReturnType<typeof useHideApp>;
  function Hider() {
    hideApp = useHideApp();
    return null;
  }
  /** The messages once nothing changes any more, without those that fade. */
  const messages = async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    const shown = document.querySelectorAll("[data-sonner-toast]:not([data-removed=true])");
    return [...shown].map(({ textContent }) => textContent.replace(/(Undo|Retry)$/, ""));
  };
  const noAnswer = new NoAnswerError("no answer");

  /** Shows the page that the owner hides `app-1` from. */
  async function open(place: string): Promise<QueryClient> {
    if (place !== "an app page that was opened directly") {
      const { client, setOpen } = await show();
      if (place === "an app page after the overview") setOpen(false);
      renderInTheme("light", hiderIn(client));
      return client;
    }
    server.apps = appsOf(4);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderInTheme(
      "light",
      <>
        {hiderIn(client)}
        <Toaster label="Notifications" closeLabel="Close" />
      </>,
    );
    return client;
  }
  const hiderIn = (client: QueryClient) => (
    <QueryClientProvider client={client}>
      <IntlProvider messages={MESSAGES}>
        <Hider />
      </IntlProvider>
    </QueryClientProvider>
  );

  const PLACES = [
    "an app page that was opened directly",
    "an app page after the overview",
    "the overview",
  ];
  const cases = PLACES.flatMap((place) => [
    { place, what: "an aborted request", error: noAnswer, isStored: false },
    { place, what: "a refusal", error: refusal("internal"), isStored: false },
    { place, what: "a lost answer", error: noAnswer, isStored: true },
  ]);

  it.each(cases)("Hide app on $place, $what", async ({ place, error, isStored }) => {
    const client = await open(place);
    const { fail } = gate();
    act(() => hideApp(appOf(1)));
    if (isStored) server.hidden.add("id-1");
    await fail(error);

    expect(await messages()).toEqual([isStored ? HIDDEN : "Couldn't hide octo/app-1."]);
    const list = client.getQueryData<AppList>(APP_LIST);
    if (list) expect(list.apps.some(({ id }) => id === "id-1")).toBe(!isStored);
  });

  it.each(cases)("Undo on $place, $what", async ({ place, error, isStored }) => {
    const client = await open(place);
    act(() => hideApp(appOf(1)));
    await waitFor(() => expect(server.hidden.size).toBe(1));
    await screen.findByText(HIDDEN);
    const { fail } = gate();
    await press("Undo");
    if (isStored) server.hidden.clear();
    await fail(error);

    expect(await messages()).toEqual([
      isStored ? "octo/app-1 restored." : "Couldn't unhide octo/app-1.",
    ]);
    const list = client.getQueryData<AppList>(APP_LIST);
    if (list) expect(list.apps.some(({ id }) => id === "id-1")).toBe(isStored);
  });

  it("Undo in an overview that opened after the hide waits for the place in the list of the server", async () => {
    server.apps = appsOf(4);
    server.hidden.add("id-2");
    const { client } = await show(visible());
    server.apps = appsOf(4);
    renderInTheme("light", hiderIn(client));
    act(() => hideApp(appOf(2)));
    await screen.findByText(/^octo\/app-2 hidden/);
    const { open: answer } = gate();
    await press("Undo");
    expect(names()).toEqual(["app-0", "app-1", "app-3"]);
    await act(() => client.refetchQueries({ queryKey: APP_LIST }));
    expect(names()).toEqual(["app-0", "app-1", "app-3"]);

    await answer();

    await waitFor(() => expect(names()).toEqual(["app-0", "app-1", "app-2", "app-3"]));
    await waitFor(() => expect(link("app-2")).toHaveFocus());
  });

  /** Hides from an app page that was opened directly, and opens the overview while the request runs. */
  async function hideDirectly() {
    const { client, setOpen } = await show();
    setOpen(false);
    client.removeQueries({ queryKey: APP_LIST });
    renderInTheme("light", hiderIn(client));
    const { fail } = gate();
    act(() => hideApp(appOf(1)));
    await act(() => Promise.resolve(setOpen(true)));
    expect(names()).toEqual(["app-0", "app-2", "app-3"]);
    return fail;
  }
  const failList = () => {
    const list = Promise.withResolvers<undefined>();
    server.listGates.push(list.promise);
    return () => act(() => Promise.resolve(list.reject(noAnswer)));
  };

  it("a slow failure brings the app back into an overview whose list cannot be read", async () => {
    const fail = await hideDirectly();
    const stop = failList();
    await fail(refusal("internal"));
    await stop();
    expect(await messages()).toEqual(["Couldn't hide octo/app-1."]);
    expect(names()).toContain("app-1");
  });

  it("Retry without a connection brings the app back too", async () => {
    const fail = await hideDirectly();
    await fail(refusal("internal"));
    await waitFor(() => expect(names()).toEqual(["app-0", "app-1", "app-2", "app-3"]));

    const again = gate();
    await press("Retry");
    await waitFor(() => expect(names()).not.toContain("app-1"));
    const stop = failList();
    await again.fail(noAnswer);
    await stop();
    expect(await messages()).toEqual(["Couldn't hide octo/app-1."]);
    expect(names()).toContain("app-1");
  });

  it("claims nothing if a list was asked for and never came", async () => {
    const client = await open("an app page that was opened directly");
    const never = () => Promise.reject(noAnswer);
    await client.prefetchQuery({ queryKey: APP_LIST, queryFn: never, retry: false });
    const { fail } = gate();
    const list = Promise.withResolvers<undefined>();
    server.listGates.push(list.promise);
    act(() => hideApp(appOf(1)));
    await fail(noAnswer);
    await act(() => Promise.resolve(list.reject(noAnswer)));
    expect(await messages()).toEqual(["Couldn't hide octo/app-1."]);
  });
});
