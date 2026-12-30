"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { AppHeaderSkeleton } from "@/features/app-detail/ui/header";
import { newestChanges } from "@/features/portfolio/ui/visibility-changes";

/** An app by its address. Upper and lower case do not matter there. */
const keyOf = (owner: string, name: string) => `${owner}/${name}`.toLowerCase();

interface HiddenGuardProps {
  owner: string;
  repo: string;
  children: ReactNode;
}

/**
 * "Back" shows a page as the router keeps it, also of an app that this browser has hidden since then. Such a
 * page shows nothing until the server has said what is there now.
 */
export function HiddenGuard({ owner, repo, children }: HiddenGuardProps) {
  const router = useRouter();
  const cache = useQueryClient();
  const readHide = () => {
    const change = [...newestChanges(cache).values()].find(
      ({ state: { variables } }) =>
        variables && keyOf(variables.app.owner, variables.app.name) === keyOf(owner, repo),
    )?.state;
    if (change?.variables?.visibility !== "hidden" || change.status === "error") return "none";
    return change.status === "success" ? "done" : "running";
  };
  const hide = useSyncExternalStore(
    (listener) => cache.getMutationCache().subscribe(listener),
    readHide,
    () => "none",
  );
  // A page that was there before the hide stays until the overview takes its place.
  const [cached, setCached] = useState(hide === "none" ? undefined : { page: children });
  // The hide has failed, or the server has given a new page, which can also say that there is none.
  if (cached && (hide === "none" || cached.page !== children)) setCached(undefined);
  const shouldAsk = cached !== undefined && hide === "done";

  useEffect(() => {
    // This empties the cache of the router too, with every other page of the app.
    if (shouldAsk) router.refresh();
  }, [shouldAsk, router]);

  return cached ? <AppHeaderSkeleton /> : children;
}
