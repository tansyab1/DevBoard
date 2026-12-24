"use client";

import { type MouseEvent, type ReactNode, useEffect, useState } from "react";

const START = "/auth/github/start";

/** A new tab, a new window or a download. This page then stays as it is. */
const opensElsewhere = (event: MouseEvent) =>
  event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/**
 * Starts the sign-in. A plain link and never `next/link`, which would fetch the address early: every request
 * of it sets a cookie and counts for the rate limit. It also works without JavaScript.
 *
 * `SignInButton` gives it its look from the server. `Button` in here would send the tables that merge class
 * names to the browser, and the page would miss its limit for JavaScript (NR-003).
 */
export function GithubLink({
  className,
  children,
  pending,
}: {
  className: string;
  children: ReactNode;
  /** Takes the place of `children` from the press until the browser has left. */
  pending: ReactNode;
}) {
  const [isLeaving, setIsLeaving] = useState(false);

  useEffect(() => {
    // "Back" can bring this page back exactly as it was left, still waiting.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setIsLeaving(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const onClick = (event: MouseEvent) => {
    if (isLeaving) event.preventDefault();
    else if (!opensElsewhere(event)) setIsLeaving(true);
  };

  return (
    <a
      href={START}
      data-slot="button"
      aria-busy={isLeaving || undefined}
      aria-disabled={isLeaving || undefined}
      onClick={onClick}
      className={className}
    >
      {isLeaving ? pending : children}
    </a>
  );
}
