import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { type InboxFilters, parseFilters, writeFilters } from "./filters";

/**
 * The filters, which the address holds. It uses the history of the browser and not the router: the list comes
 * from the API, so nothing is asked from the server of the page.
 */
function createFilterStore(search: string) {
  let filters = parseFilters(search);
  let page: string | undefined;
  const listeners = new Set<() => void>();

  /** Back, Forward or a link: the address decides. */
  const adopt = () => {
    if (window.location.pathname !== page) return;
    const next = parseFilters(window.location.search);
    if (writeFilters("", next) === writeFilters("", filters)) return;
    filters = next;
    listeners.forEach((listener) => listener());
  };

  return {
    read: () => filters,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** A choice, which Back takes back. */
    choose: (change: Partial<InboxFilters>) => {
      const { pathname, search: now, hash } = window.location;
      const next = writeFilters(now, { ...filters, ...change });
      // A link may already have led to another page.
      if (pathname !== page || next === now) return;
      window.history.pushState(null, "", pathname + next + hash);
      adopt();
    },
    adopt,
    start: () => {
      page = window.location.pathname;
      adopt();
      window.addEventListener("popstate", adopt);
      return () => window.removeEventListener("popstate", adopt);
    },
  };
}

export function useFilters() {
  const params = useSearchParams().toString();
  const [store] = useState(() => createFilterStore(params));
  const filters = useSyncExternalStore(store.subscribe, store.read, store.read);

  useLayoutEffect(() => store.start(), [store]);
  // Next.js has a new address, for example from a link to this page.
  useEffect(() => store.adopt(), [store, params]);

  return { filters, choose: store.choose };
}
