import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { InboxItemData } from "@/components/devboard/inbox-item";
import { type InboxFilters, parseFilters } from "../filters/filters";
import type { InboxPage } from "../list/inbox-query";
import { INBOX_ITEMS } from "../list/waiting-count";

type Pages = InfiniteData<InboxPage, string | undefined>;
type Counted = Omit<InboxFilters, "dismissed">;

const LISTS = [INBOX_ITEMS, "list"] as const;
const COUNTS = [INBOX_ITEMS, "count"] as const;

export interface Change {
  readonly item: InboxItemData;
  readonly isDismissed: boolean;
}

/** The item as one of the lists has it. */
export function findItem(client: QueryClient, id: string): InboxItemData | undefined {
  return client
    .getQueriesData<Pages>({ queryKey: LISTS })
    .flatMap(([, list]) => list?.pages ?? [])
    .flatMap(({ items }) => items)
    .find((item) => item.id === id);
}

/** Shows in every list and count that the item is dismissed, or that it waits again, before the server says so. */
export function showDismissal(client: QueryClient, { item, isDismissed }: Change): void {
  for (const [queryKey] of client.getQueriesData<Pages>({ queryKey: LISTS })) {
    const filters = parseFilters(String(queryKey[LISTS.length]));
    if (!matches(item, filters)) continue;
    client.setQueryData<Pages>(
      queryKey,
      (list) => list && { ...list, pages: changePages(list.pages, item, isDismissed, filters) },
    );
  }
  for (const [queryKey] of client.getQueriesData<number>({ queryKey: COUNTS })) {
    if (!matches(item, queryKey[COUNTS.length] as Counted)) continue;
    client.setQueryData<number>(queryKey, (count) =>
      count === undefined ? undefined : changeCount(count, isDismissed),
    );
  }
}

const matches = ({ app, kind, isFirstTimeContributor }: InboxItemData, filters: Counted) =>
  (filters.app ?? app.id) === app.id &&
  (filters.type ?? kind) === kind &&
  (!filters.first || isFirstTimeContributor);

const changeCount = (count: number, isDismissed: boolean) =>
  Math.max(0, count + (isDismissed ? -1 : 1));

function changePages(
  pages: readonly InboxPage[],
  item: InboxItemData,
  isDismissed: boolean,
  { dismissed: showsDismissed }: InboxFilters,
): InboxPage[] {
  if (showsDismissed) {
    // Its number counts the dismissed items too.
    const change = (each: InboxItemData) => (each.id === item.id ? { ...each, isDismissed } : each);
    return pages.map((page) => ({ ...page, items: page.items.map(change) }));
  }
  const total = (page: InboxPage) => ({
    ...page.meta,
    total: changeCount(page.meta.total, isDismissed),
  });
  const place = isDismissed ? -1 : placeOf(pages, item);
  return pages.map((page, index) => {
    const others = page.items.filter(({ id }) => id !== item.id);
    const items =
      index === place ? [...others, { ...item, isDismissed: false }].sort(inOrder) : others;
    return { items, meta: total(page) };
  });
}

/** The page with the first item that comes after it. The last one is right only if nothing follows it. */
function placeOf(pages: readonly InboxPage[], item: InboxItemData): number {
  const found = pages.findIndex(({ items }) => items.some((each) => inOrder(item, each) < 0));
  if (found >= 0) return found;
  return pages.at(-1)?.meta.nextCursor === null ? pages.length - 1 : -1;
}

/** Longest waiting first, as the API sorts. */
function inOrder(one: InboxItemData, other: InboxItemData): number {
  const time = Date.parse(one.waitingSince) - Date.parse(other.waitingSince);
  if (time !== 0) return time;
  return one.id < other.id ? -1 : 1;
}
