import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster, toast } from "@/components/ui/sonner";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { useIsMobile } from "@/hooks/use-mobile";
import { ApiError, callApi, NoAnswerError } from "@/platform/http/client";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { AppsSettings } from "./apps-settings";
import type { HiddenApp } from "./hidden-apps";
import type { VisibleApp } from "./visible-apps";

vi.mock("@/platform/http/client", { spy: true });
vi.mock("@/hooks/use-mobile", { spy: true });

const { settings, common, problem, appActions, status } = CATALOGUE;
const HIDDEN_AT = new Date("2026-12-03T06:00:00Z");
const visibleOf = (count: number): VisibleApp[] =>
  Array.from({ length: count }, (_, index) => ({
    ...{ id: `v${index}`, owner: "octo", name: `app-${index}`, status: "building" as const },
  }));
const HIDDEN: HiddenApp[] = [
  { id: "h1", owner: "octo", name: "old", hiddenAt: HIDDEN_AT, repositoryId: "111" },
  { id: "h2", owner: "octo", name: "older", hiddenAt: HIDDEN_AT, repositoryId: "222" },
];

/** What the server knows of the purged repositories, and how it answers. */
const server = { purged: [] as string[], fail: {} as Record<string, Error[]> };
const requests = (method: string) =>
  vi.mocked(callApi).mock.calls.filter(([one]) => one === method);

beforeEach(() => {
  vi.mocked(useIsMobile).mockReturnValue(false);
  Object.assign(server, { purged: [], fail: {} });
  vi.mocked(callApi)
    .mockReset()
    .mockImplementation((async (method: string, _path: string, input: never) => {
      await Promise.resolve();
      const failure = server.fail[method]?.shift();
      if (failure) {
        if (failure instanceof ApiError && failure.code === "not_found")
          server.purged = server.purged.slice(1);
        throw failure;
      }
      if (method === "get") {
        const { cursor = "0", limit } = (input as { query: { cursor?: string; limit: number } })
          .query;
        const end = Number(cursor) + limit;
        const data = server.purged.slice(Number(cursor), end);
        const nextCursor = end < server.purged.length ? String(end) : null;
        return { data: data.map((githubRepoId) => ({ githubRepoId })), meta: { nextCursor } };
      }
      if (method === "delete") {
        const { githubRepoId } = (input as { path: { githubRepoId: string } }).path;
        server.purged = server.purged.filter((id) => id !== githubRepoId);
      }
      return undefined;
    }) as never);
});
afterEach(async () => {
  toast.dismiss();
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
});
const refusal = (code: number, name: string) =>
  new ApiError(name as "not_found", code, "id", [], undefined);

const search = (apps: readonly VisibleApp[], query: string) =>
  apps.filter(({ name }) => name.includes(query.trim()));
const onOutdated = vi.fn();
const onRetry = vi.fn();
interface PageProps {
  visible?: VisibleApp[] | undefined;
  hidden?: HiddenApp[] | undefined;
  hasFailed?: boolean;
}
const undo: { of: (app: VisibleApp) => void } = { of: () => {} };

/** The lists as the page keeps them. */
function Page(props: PageProps) {
  const [visible, setVisible] = useState(props.visible);
  const [hidden, setHidden] = useState(props.hidden);
  const [restoredId, setRestoredId] = useState<string>();
  const { hasFailed = false } = props;
  useEffect(() => {
    undo.of = (app) => {
      setVisible((apps) => [...(apps ?? []), app]);
      setRestoredId(app.id);
    };
  }, []);
  return (
    <AppsSettings
      visible={{
        apps: { items: visible, hasFailed, onRetry },
        search,
        // As the cache does it: a moment later.
        onHide: ({ id }) =>
          queueMicrotask(() => setVisible((apps) => apps?.filter((app) => app.id !== id))),
        restored: restoredId
          ? { id: restoredId, onFocused: () => setRestoredId(undefined) }
          : undefined,
        importHref: "/onboarding?step=scope",
      }}
      hidden={{
        apps: { items: hidden, hasFailed, onRetry },
        onUnhide: ({ id }) => setHidden((apps) => apps?.filter((app) => app.id !== id)),
        onPurged: ({ id }) => setHidden((apps) => apps?.filter((app) => app.id !== id)),
        onOutdated,
      }}
    />
  );
}
async function open(
  props: PageProps,
  {
    theme = "light",
    isLoading = false,
  }: { theme?: (typeof THEMES)[number]; isLoading?: boolean } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const messages = { settings, common, problem, appActions, status };
  const shown = renderInTheme(
    theme,
    <QueryClientProvider client={client}>
      <IntlProvider messages={messages}>
        <Page {...props} />
        <Toaster label="Notifications" closeLabel="Close" />
      </IntlProvider>
    </QueryClientProvider>,
  );
  if (!isLoading) {
    await waitFor(() => expect(shown.container.querySelector("[aria-busy=true]")).toBeNull());
  }
  return shown;
}
const button = (name: string) => screen.getByRole("button", { name });
const heading = (name: string | RegExp) => screen.getByRole("heading", { level: 3, name });
const rowOf = (name: string) => screen.getByRole("rowheader", { name: new RegExp(name) });

describe("the visible apps", () => {
  it("can be searched and hidden, and the focus goes to the next Hide", async () => {
    await open({ visible: visibleOf(3), hidden: [] });
    const table = screen.getByRole("table", { name: "Visible apps (3)" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((one) => one.textContent),
    ).toEqual([...["App", "Status", "Action"]]);
    expect(within(table).getAllByText("Building")).toHaveLength(3);

    fireEvent.change(screen.getByLabelText("Find an app"), { target: { value: "app-1" } });
    expect(screen.getAllByRole("rowheader").map((one) => one.textContent)).toEqual(["octo/app-1"]);
    fireEvent.click(button("Clear search"));

    for (const [hidden, next] of [
      [1, 2],
      [2, 0],
    ]) {
      button(`Hide octo/app-${hidden}`).focus();
      fireEvent.click(button(`Hide octo/app-${hidden}`));
      await waitFor(() => expect(button(`Hide octo/app-${next}`)).toHaveFocus());
      // The focus goes first, and the row a moment later.
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: `Hide octo/app-${hidden}` })).toBeNull(),
      );
    }
    fireEvent.click(button("Hide octo/app-0"));
    await waitFor(() => expect(heading("Visible apps (0)")).toHaveFocus());
    expect(screen.getByText("No visible apps.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Import repositories" })).toHaveAttribute(
      ...(["href", "/onboarding?step=scope"] as const),
    );
  });

  it("has 20 on a page, and the focus follows onto it", async () => {
    await open({ visible: visibleOf(41), hidden: [] });
    const names = () => screen.getAllByRole("rowheader").map((one) => one.textContent);
    expect(names()).toHaveLength(20);
    expect(screen.getByText("Page 1 of 3")).toBeVisible();
    expect(button("Previous page")).toHaveAttribute("aria-disabled", "true");

    // The next row comes from the next page.
    fireEvent.click(button("Hide octo/app-19"));
    await waitFor(() => expect(button("Hide octo/app-20")).toHaveFocus());

    fireEvent.click(button("Next page"));
    expect(names()).toEqual(
      visibleOf(41)
        .slice(21)
        .map(({ name }) => `octo/${name}`),
    );
    // Two pages are left.
    expect(button("Next page")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Page 2 of 2")).toBeVisible();
    fireEvent.click(button("Previous page"));
    expect(names()[0]).toBe("octo/app-0");
  });

  it("hiding the only app of the last page goes to the page before", async () => {
    await open({ visible: visibleOf(21), hidden: [] });
    fireEvent.click(button("Next page"));
    fireEvent.click(button("Hide octo/app-20"));
    await waitFor(() => expect(button("Hide octo/app-19")).toHaveFocus());
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("a search goes to its first page, and says if it finds nothing", async () => {
    await open({ visible: visibleOf(41), hidden: [] });
    fireEvent.click(button("Next page"));
    const field = screen.getByLabelText("Find an app");
    fireEvent.change(field, { target: { value: "app-" } });
    expect(screen.getByText("Page 1 of 3")).toBeVisible();
    fireEvent.change(field, { target: { value: "app-1" } });
    expect(screen.getAllByRole("rowheader")).toHaveLength(11);
    fireEvent.change(field, { target: { value: " none " } });
    expect(screen.getByText('No apps match "none".')).toHaveAttribute("role", "status");
    expect(screen.queryByRole("table")).toBeNull();
    expect(heading("Visible apps (41)")).toBeVisible();
  });

  it("an app that Undo brings back has the focus on its Hide, on its page", async () => {
    await open({ visible: visibleOf(20), hidden: [] });
    const [app] = visibleOf(1).map((one) => ({ ...one, id: "back", name: "back" }));
    if (app) act(() => undo.of(app));
    await waitFor(() => expect(button("Hide octo/back")).toHaveFocus());
    expect(screen.getByText("Page 2 of 2")).toBeVisible();
  });

  it("one that the search leaves out gives the focus to the heading", async () => {
    await open({ visible: visibleOf(2), hidden: [] });
    fireEvent.change(screen.getByLabelText("Find an app"), { target: { value: "app-1" } });
    act(() => undo.of({ id: "back", owner: "octo", name: "back", status: "idea" }));
    await waitFor(() => expect(heading("Visible apps (3)")).toHaveFocus());
  });
});

describe("the hidden apps", () => {
  it("say since when, and Unhide moves the focus to the next row", async () => {
    await open({ visible: [], hidden: HIDDEN });
    expect(heading("Hidden apps (2)")).toBeVisible();
    expect(rowOf("octo/oldH").textContent).toBe("octo/oldHidden 3 Dec 2026");
    fireEvent.click(button("Unhide octo/old"));
    await waitFor(() => expect(button("Unhide octo/older")).toHaveFocus());
    fireEvent.click(button("Unhide octo/older"));
    await waitFor(() => expect(heading("Hidden apps (0)")).toHaveFocus());
    expect(screen.getByText(settings.apps.noHidden)).toBeVisible();
  });

  it("a row without a known date has none", async () => {
    await open({ visible: [], hidden: [{ id: "h1", owner: "octo", name: "old" }] });
    expect(rowOf("octo/old").textContent).toBe("octo/old");
  });

  it("purged row shows the ID only", async () => {
    server.purged = ["123456789"];
    await open({ visible: [], hidden: [] });
    expect(heading("Hidden apps (1)")).toBeVisible();
    const row = rowOf("Purged").closest("tr");
    expect(row).toHaveTextContent(/^Purged repository · ID 123456789PurgedUnhide and re-import$/);
  });

  it("reads every page of the purged ones", async () => {
    server.purged = Array.from({ length: 201 }, (_, index) => String(index + 1));
    await open({ visible: [], hidden: [] });
    await waitFor(() => expect(heading("Hidden apps (201)")).toBeVisible());
    expect(requests("get")).toHaveLength(3);
  });
});

describe("a purge", () => {
  const openDialog = async (name = "octo/old") => {
    button(`Purge data for ${name}…`).focus();
    fireEvent.click(button(`Purge data for ${name}…`));
    await screen.findByRole("alertdialog");
  };

  it("Cancel gives the focus back to its button", async () => {
    await open({ visible: [], hidden: HIDDEN });
    await openDialog("octo/older");
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(button("Purge data for octo/older…")).toHaveFocus());
    expect(requests("post")).toEqual([]);
  });

  it("turns the row into its purged form, and the focus goes to its action", async () => {
    server.purged = ["9"];
    await open({ visible: [], hidden: HIDDEN });
    // The list of the server may still be without it.
    await openDialog();
    fireEvent.click(button("Purge data"));
    await waitFor(() => expect(button("Unhide and re-import repository 111")).toHaveFocus());
    expect(requests("post")).toMatchObject([
      ["post", expect.any(String), { path: { appId: "h1" } }],
    ]);
    expect(document.body).not.toHaveTextContent("octo/oldHidden");
    expect(heading("Hidden apps (3)")).toBeVisible();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("without a known ID the heading gets the focus", async () => {
    await open({ visible: [], hidden: [{ id: "h1", owner: "octo", name: "old" }] });
    await openDialog();
    fireEvent.click(button("Purge data"));
    await waitFor(() => expect(heading("Hidden apps (0)")).toHaveFocus());
  });

  it("that was rolled back loads the lists again, and the row stays", async () => {
    server.fail.post = [refusal(503, "rolled_back")];
    await open({ visible: [], hidden: HIDDEN });
    await openDialog();
    fireEvent.click(button("Purge data"));
    await screen.findByText(settings.purgeDialog.notPurged);
    expect(onOutdated).toHaveBeenCalledOnce();
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(button("Purge data for octo/old…")).toHaveFocus());
  });

  it("of an app that is visible again loads the lists again, and the focus goes to the heading", async () => {
    server.fail.post = [refusal(409, "app_visible")];
    await open({ visible: [], hidden: HIDDEN });
    await openDialog();
    fireEvent.click(button("Purge data"));
    await screen.findByText(settings.purgeDialog.visibleAgain);
    expect(onOutdated).toHaveBeenCalledOnce();
    fireEvent.click(button("Close"));
    await waitFor(() => expect(heading("Hidden apps (2)")).toHaveFocus());
  });
});

describe("Unhide and re-import", () => {
  const NAME = "Unhide and re-import repository 111";

  /** Both tries fail for the page. The server has done it, or not. */
  it.each<[string, Error[]]>([
    ["no answer to both", [new NoAnswerError(), new NoAnswerError()]],
    ["500 to the repeat", [new NoAnswerError(), refusal(500, "internal_error")]],
    ["429 to the repeat", [new NoAnswerError(), refusal(429, "rate_limited")]],
    ["500 at once", [refusal(500, "internal_error")]],
  ])("the list says that it is done, after %s", async (_, failures) => {
    [server.purged, server.fail.delete] = [["111", "222"], failures];
    await open({ visible: [], hidden: [] });
    button(NAME).focus();
    server.purged = ["222"];
    fireEvent.click(button(NAME));
    await screen.findByText("Repository 111 is importing again.");
    expect(screen.queryByText("Couldn't re-import repository 111.")).toBeNull();
    await waitFor(() => expect(button("Unhide and re-import repository 222")).toHaveFocus());
  });

  it("without a list either, nobody knows, so it can be tried again", async () => {
    server.purged = ["111"];
    server.fail.delete = [refusal(500, "internal_error")];
    await open({ visible: [], hidden: [] });
    server.fail.get = [new NoAnswerError()];
    fireEvent.click(button(NAME));
    await screen.findByText("Couldn't re-import repository 111.");
    expect(button("Retry")).toBeVisible();
  });

  it.each<[string, Error[], number]>([
    ["at once", [], 1],
    ["after a lost answer", [new NoAnswerError()], 2],
    ["if another tab did it before", [refusal(404, "not_found")], 1],
  ])("takes the row away %s, and moves the focus", async (_, failures, count) => {
    [server.purged, server.fail.delete] = [["111", "222"], failures];
    await open({ visible: [], hidden: [] });
    button(NAME).focus();
    fireEvent.click(button(NAME));
    await screen.findByText("Repository 111 is importing again.");
    expect(requests("delete")).toHaveLength(count);
    await waitFor(() => expect(button("Unhide and re-import repository 222")).toHaveFocus());
    await waitFor(() => expect(heading("Hidden apps (1)")).toBeVisible());
  });

  it("does not take the focus from a place that the owner has gone to", async () => {
    server.purged = ["111", "222"];
    await open({ visible: visibleOf(1), hidden: [] });
    fireEvent.click(button(NAME));
    screen.getByLabelText("Find an app").focus();
    await screen.findByText("Repository 111 is importing again.");
    expect(screen.getByLabelText("Find an app")).toHaveFocus();
  });

  it("a failure keeps the row, with Retry", async () => {
    server.purged = ["111"];
    server.fail.delete = [new NoAnswerError(), new NoAnswerError()];
    await open({ visible: [], hidden: [] });
    fireEvent.click(button(NAME));
    await screen.findByText("Couldn't re-import repository 111.");
    expect(button(NAME)).toBeVisible();
    fireEvent.click(button("Retry"));
    await screen.findByText("Repository 111 is importing again.");
  });

  it("without a session it says nothing", async () => {
    server.purged = ["111"];
    server.fail.delete = [refusal(401, "unauthenticated")];
    await open({ visible: [], hidden: [] });
    fireEvent.click(button(NAME));
    await waitFor(() => expect(requests("delete")).toHaveLength(1));
    await act(async () => {});
    expect(screen.queryByText("Couldn't re-import repository 111.")).toBeNull();
  });
});

describe("the page", () => {
  it("loads with its headings, and both lists are busy", async () => {
    vi.mocked(callApi).mockReturnValue(new Promise(() => {}));
    await open({}, { isLoading: true });
    expect(screen.getAllByRole("heading").map((one) => one.textContent)).toEqual([
      ...["Apps", "Visible apps", "Hidden apps"],
    ]);
    for (const group of screen.getAllByRole("group")) {
      expect(group).toHaveAttribute("aria-busy", "true");
    }
    expect(screen.queryByText("No visible apps.")).toBeNull();
    expect(screen.queryByText(settings.apps.noHidden)).toBeNull();
  });

  it("each list that cannot be read says so, with Retry", async () => {
    server.fail.get = [new NoAnswerError()];
    await open({ hasFailed: true });
    expect(screen.getAllByText("Couldn't load the apps.")).toHaveLength(2);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    for (const retry of screen.getAllByRole("button", { name: "Retry" })) fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(requests("get")).toHaveLength(2));
  });

  it("below 768 px it is a list with the same rows and buttons", async () => {
    vi.mocked(useIsMobile).mockReturnValue(true);
    server.purged = ["111"];
    await open({ visible: visibleOf(2), hidden: HIDDEN });
    expect(screen.queryByRole("table")).toBeNull();
    expect(
      within(screen.getByRole("list", { name: "Visible apps (2)" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    expect(
      within(screen.getByRole("list", { name: "Hidden apps (3)" })).getAllByRole("button"),
    ).toHaveLength(5);
    fireEvent.click(button("Hide octo/app-0"));
    await waitFor(() => expect(button("Hide octo/app-1")).toHaveFocus());
  });

  it.each(THEMES)("has no violation (%s)", async (theme) => {
    server.purged = ["9"];
    for (const isMobile of [false, true]) {
      vi.mocked(useIsMobile).mockReturnValue(isMobile);
      const { unmount, container } = await open(
        { visible: visibleOf(21), hidden: HIDDEN },
        { theme },
      );
      await expectNoAxeViolations(container);
      unmount();
    }
  });
});
