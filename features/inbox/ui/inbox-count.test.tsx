import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { callApi } from "@/platform/http/client";
import {
  answer,
  askedFor,
  inboxPage,
  itemsOf,
  newClient,
  openAddress,
  pageOf,
  startOf,
} from "@/tests/fixtures/inbox-screen";
import { parseFilters } from "./filters/filters";
import { InboxCount } from "./list/inbox-count";

const address = vi.hoisted(() => ({ path: "/" }));
vi.mock("@/platform/http/client", { spy: true });
vi.mock("next/navigation", () => ({
  usePathname: () => address.path,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

beforeEach(() => {
  address.path = "/";
  openAddress();
});

const badge = (client = newClient()) => (
  <QueryClientProvider client={client}>
    <IntlProvider messages={{ shell: CATALOGUE.shell }}>
      <InboxCount />
    </IntlProvider>
  </QueryClientProvider>
);
const COUNT_ONLY = { first: false, dismissed: false, limit: 1 };

it("the badge of the navigation shows the number of waiting items", async () => {
  answer(() => pageOf(itemsOf(1), { total: 14 }));
  const { container } = render(badge());
  expect(container.querySelector("[data-slot=skeleton]")).not.toBeNull();
  expect(await screen.findByText("14")).toBeVisible();
  expect(askedFor()).toEqual([COUNT_ONLY]);
});

it("no badge if nothing waits or the count cannot be read", async () => {
  answer(() => pageOf([]));
  const none = render(badge());
  await waitFor(() => expect(none.container).toBeEmptyDOMElement());
  answer(() => undefined);
  const failed = render(badge());
  await waitFor(() => expect(failed.container).toBeEmptyDOMElement());
});

it("on the inbox, the list gives the count without a request of its own", async () => {
  address.path = "/inbox";
  const client = newClient();
  render(
    <>
      {badge(client)}
      {inboxPage(Promise.resolve(startOf(pageOf(itemsOf(2), { total: 14 }))), { client })}
    </>,
  );
  expect(await screen.findByText("14")).toBeVisible();
  expect(callApi).not.toHaveBeenCalled();
});

it.each(["?type=issue", "?dismissed=true"])(
  "with %s, the total of the list is never the count of the badge",
  async (search) => {
    address.path = "/inbox";
    openAddress(search);
    vi.mocked(callApi).mockReturnValue(new Promise(() => undefined) as never);
    const client = newClient();
    const start = startOf(pageOf(itemsOf(2), { total: 15 }), parseFilters(search));
    const { container } = render(
      <>
        <nav>{badge(client)}</nav>
        {inboxPage(Promise.resolve(start), { client })}
      </>,
    );
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    // The badge hears of a count a moment later.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(container.querySelector("nav")).not.toHaveTextContent("15");
  },
);

it.each(["type", "dismissed"] as const)(
  "on the inbox with the filter %s, the badge still counts what waits",
  async (filter) => {
    address.path = "/inbox";
    const filters = {
      ...{ first: false, dismissed: filter === "dismissed" },
      ...(filter === "type" && { type: "issue" as const }),
    };
    openAddress(filter === "type" ? "?type=issue" : "?dismissed=true");
    answer(({ type, dismissed, limit }) =>
      limit === 1 && !type && !dismissed ? pageOf([], { total: 14 }) : undefined,
    );
    const client = newClient();
    const start = startOf(pageOf(itemsOf(2), { total: 15 }), filters);
    render(
      <>
        {badge(client)}
        {inboxPage(Promise.resolve(start), { client })}
      </>,
    );
    expect(await screen.findByText("14")).toBeVisible();
    expect(askedFor()).toEqual([COUNT_ONLY]);
  },
);
