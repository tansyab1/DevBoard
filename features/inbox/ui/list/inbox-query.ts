import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { use, useEffect, useMemo } from "react";
import type { InboxItemData } from "@/components/devboard/inbox-item";
import { useServerClock } from "@/lib/datetime/server-clock-provider";
import { callApi } from "@/platform/http/client";
import type { InboxApp } from "../filters/app-filter";
import { type InboxFilters, NO_FILTERS, writeFilters } from "../filters/filters";
import { INBOX_ITEMS, waitingCount } from "./waiting-count";

/** The page size of the contract if nobody asks for another. */
export const PAGE_SIZE = 50;
/** The list loads again when the owner comes back to the page after this time. */
const FRESH_MS = 60_000;

/** One page of the API. */
export interface InboxPage {
  readonly items: readonly InboxItemData[];
  readonly meta: {
    readonly serverTime: string;
    readonly nextCursor: string | null;
    readonly total: number;
  };
}

/** What the server has read for the first view. */
export interface InboxStart {
  readonly filters: InboxFilters;
  readonly page: InboxPage;
  /** The visible apps, for the filter. */
  readonly apps: readonly InboxApp[];
}
/** `null` if the server could not read it. Then the browser asks the API. */
export type Initial = Promise<InboxStart | null>;

const areSame = (a: InboxFilters, b: InboxFilters) => writeFilters("", a) === writeFilters("", b);

/** The items with these filters: first those that the server has read, then what "Load more" adds. */
export function useInboxList(filters: InboxFilters, initial: Initial) {
  const client = useQueryClient();
  const clock = useServerClock();
  const first = use(initial);
  const start = first && areSame(first.filters, filters) ? first.page : undefined;
  const queryKey = useMemo(() => [INBOX_ITEMS, "list", writeFilters("", filters)], [filters]);

  const query = useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam, signal }): Promise<InboxPage> => {
      const cursor = pageParam === undefined ? {} : { cursor: pageParam };
      const { data, meta } = await callApi("get", "/api/v1/inbox-items", {
        ...{ query: { ...filters, limit: PAGE_SIZE, ...cursor }, signal },
      });
      return { items: data, meta };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ meta }) => meta.nextCursor ?? undefined,
    ...(start && { initialData: { pages: [start], pageParams: [undefined] } }),
    staleTime: FRESH_MS,
  });

  const newest = query.data?.pages.at(-1)?.meta;
  const serverTime = newest?.serverTime;
  useEffect(() => {
    if (serverTime) clock.observe(new Date(serverTime));
  }, [clock, serverTime]);

  // A later visit: the browser still has the list of the one before.
  useEffect(() => {
    if (!start) return;
    const known = client.getQueryData<{ pages: InboxPage[] }>(queryKey);
    if (!known || known.pages.every(({ meta }) => meta.serverTime >= start.meta.serverTime)) return;
    if (known.pages.length > 1) void client.invalidateQueries({ queryKey });
    else client.setQueryData(queryKey, { pages: [start], pageParams: [undefined] });
  }, [client, queryKey, start]);

  const items = useMemo(() => query.data && withoutRepeats(query.data.pages), [query.data]);
  return { ...query, items, total: newest?.total };
}

/** An item that begins to wait anew moves to the end, so it can come twice. The first place counts. */
function withoutRepeats(pages: readonly InboxPage[]): readonly InboxItemData[] {
  const byId = new Map<string, InboxItemData>();
  for (const item of pages.flatMap(({ items }) => items)) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()];
}

/**
 * The number beside the heading, without dismissed items. The badge of the navigation gets its count from here
 * too: from the list if it holds every waiting item, or else by a request of its own.
 */
export function useShownCount(filters: InboxFilters, listTotal: number | undefined) {
  const client = useQueryClient();
  const separate = useQuery({ ...waitingCount(filters), enabled: filters.dismissed });
  const count = filters.dismissed ? separate.data : listTotal;
  const isEverything = areSame({ ...filters, dismissed: false }, NO_FILTERS);
  useQuery({ ...waitingCount(), enabled: !isEverything });

  useEffect(() => {
    if (isEverything && listTotal !== undefined && !filters.dismissed) {
      client.setQueryData(waitingCount().queryKey, listTotal);
    }
  }, [client, isEverything, filters.dismissed, listTotal]);

  return count;
}
