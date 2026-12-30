import { InboxIcon, SearchXIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ComponentProps, useRef } from "react";
import { EmptyState } from "@/components/devboard/empty-state";
import { FreshnessIndicator } from "@/components/devboard/freshness-indicator";
import { Button } from "@/components/ui/button";
import { ageText } from "@/lib/datetime/age";
import { useServerNow } from "@/lib/datetime/server-clock-provider";
import { useFocusInstead } from "./use-focus-instead";

/** How old the data of all apps is. `syncedAt` is missing as long as an app was never synced. */
export type Freshness = Pick<
  ComponentProps<typeof FreshnessIndicator>,
  "state" | "syncedAt" | "progress"
>;

/**
 * No item without a filter. That nothing waits is only true once every app was synced: `syncedAt` is the time of
 * the app that was synced longest ago, and `null` if one never was.
 */
export function NothingWaits({ freshness }: { freshness: Freshness }) {
  const t = useTranslations("inbox.empty");
  const time = useTranslations("time");
  const now = useServerNow();

  if (!freshness.syncedAt) return <NotSyncedYet freshness={freshness} />;
  return (
    <EmptyState
      icon={InboxIcon}
      variant="positive"
      headingLevel={3}
      title={t("heading")}
      description={t("body", { age: ageText(time, "ago", freshness.syncedAt, now) })}
    />
  );
}

/**
 * The one place for an app that was never synced, or a status that cannot be read. No text is decided for it, so
 * it only repeats what the top bar says, and claims nothing about the items (question 29 to the user).
 */
function NotSyncedYet({ freshness }: { freshness: Freshness }) {
  return (
    <div className="flex justify-center px-4 py-12">
      <FreshnessIndicator {...freshness} />
    </div>
  );
}

export function NoMatch({ onClear }: { onClear: () => void }) {
  const t = useTranslations();
  const ref = useRef<HTMLDivElement>(null);
  useFocusInstead(ref);
  return (
    <div ref={ref}>
      <EmptyState
        icon={SearchXIcon}
        headingLevel={3}
        title={t("inbox.noMatch")}
        description={null}
        actions={
          <Button variant="outline" className="max-md:h-(--density-control-lg)" onClick={onClear}>
            {t("common.clearFilters")}
          </Button>
        }
      />
    </div>
  );
}
