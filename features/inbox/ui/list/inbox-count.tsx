"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { NavCount } from "@/components/devboard/bottom-tab-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { waitingCount } from "./waiting-count";

/** The count grows and shrinks with each sync, also while the owner stays on a page. */
const MINUTE_MS = 60_000;

/** Beside "Inbox" in the navigation. On the inbox itself, the page gives the count: see `useShownCount`. */
export function InboxCount() {
  const isAsking = usePathname() !== "/inbox";
  const { data, isFetching } = useQuery({
    ...waitingCount(),
    enabled: isAsking,
    refetchInterval: MINUTE_MS,
  });
  if (data !== undefined) return <NavCount count={data} />;
  return isFetching && <Skeleton className="size-5 rounded-full" />;
}
