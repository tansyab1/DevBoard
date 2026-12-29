"use client";

import { useEffect, useRef, useState } from "react";
import { useIsHydrated } from "@/lib/datetime/use-is-hydrated";
import { callApi } from "@/platform/http/client";

/** The most that the contract takes. A tab in the background paints only when it is opened. */
const LONGEST_MS = 600_000;

/**
 * When the visit began, on the clock of `performance.now()`. For a page that the server has sent, that is
 * the request for it (0), and for a change of the page the moment when its first part shows.
 */
export function useVisitStart(): number {
  const isHydrated = useIsHydrated();
  const [start] = useState(() => (isHydrated ? performance.now() : 0));
  return start;
}

/** Stores one `overview_viewed` per visit, as soon as the apps are painted (R-042). */
export function useOverviewViewed(start: number, appCount: number | undefined): void {
  const isSent = useRef(false);

  useEffect(() => {
    if (appCount === undefined || isSent.current) return;
    const frame = requestAnimationFrame(() => {
      isSent.current = true;
      const renderMs = Math.min(Math.round(performance.now() - start), LONGEST_MS);
      const body = { event: "overview_viewed", fields: { appCount, renderMs } } as const;
      // It only counts views. The owner can do nothing about a failure.
      callApi("post", "/api/v1/usage-events", { body }).catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [appCount, start]);
}
