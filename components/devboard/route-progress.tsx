"use client";

import { type MouseEvent, useEffect, useState, useTransition } from "react";
import { cn } from "@/lib/utils";

/** ux-spec.md §6. A shorter change needs no sign. */
const DELAY_MS = 300;
/** `motion.duration.fast`, the time of the fade at the end. */
const FADE_MS = 150;

/**
 * Whether a press on a link still waits for its page. Next.js has no event for this.
 *
 * `watchLinks` belongs on an element around all links. The `Link` of Next.js cancels the event and changes
 * the page in a transition. React handles transitions that start in the same event together, so the one
 * here ends when the page is there. `router.push()` outside a link is not seen.
 */
export function useRouteChange() {
  const [isChanging, startTransition] = useTransition();
  const [, setChange] = useState(0);

  const watchLinks = (event: MouseEvent) => {
    const isLink = event.target instanceof Element && event.target.closest("a[href]") !== null;
    if (!isLink || !event.defaultPrevented) return;
    startTransition(() => setChange((count) => count + 1));
  };

  return { isChanging, watchLinks };
}

/**
 * The line at the top for a change of the page that takes longer than 300 ms (design-system.md §7). Not
 * for a sync or an import, which show their real progress. The caller sets `aria-busy` on `main`.
 */
export function RouteProgress({ active }: { active: boolean }) {
  const [isShown, setIsShown] = useState(false);

  useEffect(() => {
    if (active === isShown) return;
    const timer = setTimeout(() => setIsShown(active), active ? DELAY_MS : FADE_MS);
    return () => clearTimeout(timer);
  }, [active, isShown]);

  if (!isShown) return null;
  return (
    <div
      aria-hidden="true"
      data-slot="route-progress"
      data-state={active ? "running" : "completing"}
      className={cn(
        "pointer-events-none fixed inset-x-0 top-0 z-(--z-sticky) h-0.5 origin-left bg-primary",
        // It never claims a share of the work, so it stops before the end until the page is there.
        "scale-x-75 transition-[transform,opacity] duration-(--motion-duration-slow) ease-out-expo starting:scale-x-0",
        "data-[state=completing]:scale-x-100 data-[state=completing]:opacity-0 data-[state=completing]:duration-(--motion-duration-fast)",
        "motion-reduce:scale-x-100",
        // Forced colours remove the background, but not a border.
        "forced-colors:border-t-2",
      )}
    />
  );
}
