"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { NavCount } from "@/components/devboard/bottom-tab-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { waitingCount } from "./waiting-count";

/** Beside "Inbox" in the navigation. On the inbox itself, the page gives the count: see `useShownCount`. */
export function InboxCount() {
  const isAsking = usePathname() !== "/inbox";
  const { data, isFetching } = useQuery({ ...waitingCount(), enabled: isAsking });
  if (data !== undefined) return <NavCount count={data} />;
  return isFetching && <Skeleton className="size-5 rounded-full" />;
}
