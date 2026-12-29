import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { createUrlStore } from "./url-store";

/** The state of the toolbar, which the address holds. The server reads the same address for the first view. */
export function useUrlState() {
  const params = useSearchParams().toString();
  const [store] = useState(() => createUrlStore(params));
  const state = useSyncExternalStore(store.subscribe, store.read, store.read);

  // Before the paint: a toolbar that follows another one takes over what that one has just written.
  useLayoutEffect(() => store.start(), [store]);
  useEffect(() => store.addressChanged(), [store, params]);

  return { state, store };
}
