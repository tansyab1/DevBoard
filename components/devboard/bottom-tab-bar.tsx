"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsHydrated } from "@/lib/datetime/use-is-hydrated";
import { cn } from "@/lib/utils";

/** The badge shows no higher number (design-system.md §7). */
const HIGHEST_COUNT = 99;

export type BottomTab = {
  href: string;
  /** Always visible. */
  label: string;
  /** A Lucide icon. */
  icon: ReactNode;
  /** A `NavCount`, or a `Skeleton` until the count is there. */
  badge?: ReactNode;
};

export type BottomTabBarProps = {
  /** Name of the navigation. */
  "aria-label": string;
  items: readonly BottomTab[];
  activeHref: string | undefined;
};

/**
 * The primary navigation below 768 px, where `Sidebar` renders nothing. The server does not know the
 * width, so its HTML has both, and the style sheet shows one of them.
 */
export function BottomTabBar({ "aria-label": name, items, activeHref }: BottomTabBarProps) {
  const isMobile = useIsMobile();
  const isHydrated = useIsHydrated();
  if (isHydrated && !isMobile) return null;

  return (
    <nav
      data-slot="bottom-tab-bar"
      aria-label={name}
      className="fixed inset-x-0 bottom-0 z-(--z-sticky) border-t bg-card pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) md:hidden"
    >
      <ul className="grid grid-cols-3">
        {items.map(({ href, label, icon, badge }) => (
          <li key={href} className="min-w-0">
            <Link
              href={href}
              prefetch={false}
              aria-current={href === activeHref ? "page" : undefined}
              className={cn(
                "relative flex h-(--shell-tab-bar-height) flex-col items-center justify-center gap-0.5 text-xs font-medium text-muted-foreground",
                "transition-colors duration-(--motion-duration-instant) hover:text-foreground active:bg-accent active:text-accent-foreground",
                "aria-[current=page]:font-semibold aria-[current=page]:text-foreground",
                // A border stays visible in forced-colours mode, a background does not.
                "aria-[current=page]:before:absolute aria-[current=page]:before:inset-x-0 aria-[current=page]:before:-top-px aria-[current=page]:before:border-t-(length:--border-width-indicator) aria-[current=page]:before:border-nav-active-indicator",
                // Inside, or the edge of the screen would cut it off.
                "focus-visible:-outline-offset-2",
              )}
            >
              <span aria-hidden="true" className="[&_svg]:size-5">
                {icon}
              </span>
              {label}
              {badge && (
                <span className="absolute start-1/2 top-1 ms-2 flex empty:hidden">{badge}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The number of waiting items beside "Inbox" in the navigation. A screen reader hears a sentence. */
export function NavCount({ count }: { count: number }) {
  const t = useTranslations("shell");
  if (count === 0) return null;

  return (
    <Badge className="rounded-full tabular-nums">
      <span aria-hidden="true">{count > HIGHEST_COUNT ? t("inboxBadgeOverflow") : count}</span>
      <span className="sr-only">{t("inboxWaiting", { count })}</span>
    </Badge>
  );
}
