import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "@testing-library/react";
import { vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { callApi, NoAnswerError } from "@/platform/http/client";
import { INBOX_TIME, inboxItem } from "./inbox-items";
import { renderInTheme } from "@/tests/helpers/theme";
import { NO_FILTERS, type InboxFilters } from "@/features/inbox/ui/filters/filters";
import { Inbox, type InboxProps } from "@/features/inbox/ui/list/inbox";
import type { InboxPage, InboxStart } from "@/features/inbox/ui/list/inbox-query";

const { inbox, time, contributor, common, problem, sync, shell } = CATALOGUE;
const MESSAGES = { inbox, time, contributor, common, problem, sync, shell };

const appOf = (digit: number, name: string) => ({
  id: `0197a2f0-0000-7000-8000-00000000000${digit}`,
  owner: "octo-org",
  name,
});
export const CLI = appOf(1, "cli-tool");
export const BOARD = appOf(2, "board");

export const minutesAgo = (count: number) => new Date(Date.parse(INBOX_TIME) - count * 60_000);

/** `count` items, numbered from `from` on. */
export const itemsOf = (count: number, from = 1) =>
  Array.from({ length: count }, (_, index) =>
    inboxItem({ id: `item-${from + index}`, number: from + index, title: `Title ${from + index}` }),
  );

export const pageOf = (items = itemsOf(2), meta: Partial<InboxPage["meta"]> = {}): InboxPage => ({
  items,
  meta: { total: items.length, nextCursor: null, serverTime: INBOX_TIME, ...meta },
});

export const startOf = (page = pageOf(), filters: InboxFilters = NO_FILTERS): InboxStart => ({
  page,
  filters,
  apps: [CLI, BOARD],
});

export const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

export type Query = Partial<{
  app: string;
  type: string;
  first: boolean;
  dismissed: boolean;
  limit: number;
  cursor: string;
}>;

/** Answers the list of the API. `undefined` is no answer. */
export function answer(give: (query: Query) => InboxPage | undefined) {
  vi.mocked(callApi).mockImplementation(((
    _: string,
    path: string,
    input: { query?: Query } = {},
  ) => {
    const page = path === "/api/v1/inbox-items" ? give(input.query ?? {}) : undefined;
    return page
      ? Promise.resolve({ data: page.items, meta: page.meta })
      : Promise.reject(new NoAnswerError(path));
  }) as never);
}

/** What the page asked the list for. */
export const askedFor = () =>
  vi
    .mocked(callApi)
    .mock.calls.filter(([, path]) => path === "/api/v1/inbox-items")
    .map((call) => (call[2] as unknown as { query: Query }).query);

type Options = Partial<Omit<InboxProps, "initial">> & { client?: QueryClient };

export function inboxPage(
  initial: Promise<InboxStart | null>,
  { client = newClient(), ...props }: Options = {},
) {
  return (
    <QueryClientProvider client={client}>
      <IntlProvider messages={MESSAGES}>
        <ServerClockProvider serverTime={INBOX_TIME}>
          <main>
            <Inbox
              initial={initial}
              freshness={{ state: "fresh", syncedAt: minutesAgo(3) }}
              loadRowWindow={() => new Promise<never>(() => undefined)}
              ScrollAnchor={() => null}
              {...props}
            />
          </main>
        </ServerClockProvider>
      </IntlProvider>
    </QueryClientProvider>
  );
}

export async function show(start: InboxStart | null = startOf(), options: Options = {}) {
  const loaded = Promise.resolve(start);
  return act(async () => {
    const page = renderInTheme("light", inboxPage(loaded, options));
    await loaded;
    return page;
  });
}

/** For `beforeEach`: the address of the page, and a wide screen. */
export function openAddress(search = "") {
  window.history.replaceState(null, "", `/inbox${search}`);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}
