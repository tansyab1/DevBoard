import { queryOptions } from "@tanstack/react-query";
import { callApi } from "@/platform/http/client";
import type { InboxFilters } from "../filters/filters";

type CountedFilters = Omit<InboxFilters, "dismissed">;

/** Every query of the inbox begins with it. */
export const INBOX_ITEMS = "inbox-items";

/**
 * A sync can change the list at any time, also while the owner stays on a page. A hidden tab does not ask, and an
 * answer that is older than this comes anew when the tab shows again. `always`: see `useFreshness`.
 */
export const EACH_MINUTE = {
  ...{ staleTime: 60_000, refetchInterval: 60_000 },
  networkMode: "always",
} as const;

/** How many items wait for the owner. Dismissed ones never count (R-029). */
export const waitingCount = ({ app, type, first }: CountedFilters = { first: false }) =>
  queryOptions({
    queryKey: [INBOX_ITEMS, "count", { app, type, first }],
    queryFn: async ({ signal }) => {
      const query = { app, type, first, dismissed: false, limit: 1 };
      return (await callApi("get", "/api/v1/inbox-items", { query, signal })).meta.total;
    },
    ...EACH_MINUTE,
  });
