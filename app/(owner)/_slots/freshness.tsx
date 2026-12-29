"use client";

import { FreshnessIndicator } from "@/components/devboard/freshness-indicator";
import { Skeleton } from "@/components/ui/skeleton";
import { useFreshness } from "@/features/sync/ui/use-freshness";
import { useIsMobile } from "@/hooks/use-mobile";

/**
 * Top bar: how old the data is. `onOpen` opens the sync center. Without it this is plain text at every
 * width, because a button would do nothing.
 */
export function Freshness({ onOpen }: { onOpen?: () => void }) {
  const freshness = useFreshness();
  const isMobile = useIsMobile();

  if (!freshness) {
    return (
      <span aria-busy="true">
        <Skeleton className="w-24 @max-2xs:w-7" />
      </span>
    );
  }
  if (!onOpen) return <FreshnessIndicator {...freshness} isInTopBar />;
  return <FreshnessIndicator {...freshness} isInTopBar onOpen={onOpen} iconOnly={isMobile} />;
}
