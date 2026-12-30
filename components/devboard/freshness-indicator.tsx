"use client";

import {
  CircleCheckIcon,
  CircleMinusIcon,
  CircleQuestionMarkIcon,
  CircleXIcon,
  ClockAlertIcon,
  type LucideIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ageText, isStale } from "@/lib/datetime/age";
import { useServerNow } from "@/lib/datetime/server-clock-provider";
import { cn } from "@/lib/utils";

const QUIET = "border-0 bg-transparent px-0 font-normal text-health-fresh-fg";

const LOOKS = {
  fresh: { icon: CircleCheckIcon, className: QUIET },
  syncing: { icon: RefreshCwIcon, className: cn(QUIET, "text-health-syncing-fg") },
  stale: { icon: ClockAlertIcon, className: "bg-health-stale-bg text-health-stale-fg" },
  error: { icon: CircleXIcon, className: "bg-health-sync-error-bg text-health-sync-error-fg" },
  never: { icon: CircleMinusIcon, className: QUIET },
  unavailable: { icon: CircleQuestionMarkIcon, className: QUIET },
} as const satisfies Record<string, { icon: LucideIcon; className: string }>;

export type FreshnessState = keyof typeof LOOKS;

export type FreshnessIndicatorProps = {
  /** From the API, or `unavailable` if the state cannot be read. */
  state: FreshnessState;
  /** Decides between `fresh` and `stale`, because data gets older while the page is open. */
  syncedAt?: Date | null;
  /** Of a running import. */
  progress?: { done: number; total: number };
  /**
   * In the top bar only the icon is seen where the text has no room, with large text on a phone. The text stays
   * for screen readers.
   */
  isInTopBar?: boolean;
  className?: string;
} & (
  | {
      /** Opens the sync center. Without it the indicator is plain text. */
      onOpen: () => void;
      /** Below 768 px. A running import still shows its text. */
      iconOnly?: boolean;
    }
  | { onOpen?: undefined; iconOnly?: undefined }
);

/** What the data is like now. It may have become stale since the API answered. */
function useSignal({ state, syncedAt, progress }: FreshnessIndicatorProps) {
  const t = useTranslations("sync");
  const time = useTranslations("time");
  const now = useServerNow();

  if (state === "syncing") {
    return { look: LOOKS.syncing, text: progress ? t("importing", progress) : t("syncing") };
  }
  if (state === "error") return { look: LOOKS.error, text: t("failed") };
  if (state === "never") return { look: LOOKS.never, text: t("never") };
  // Without a date, neither "fresh" nor "stale" would be a true statement.
  if (state === "unavailable" || !syncedAt) {
    return { look: LOOKS.unavailable, text: t("unavailable") };
  }
  if (isStale(syncedAt, now)) {
    return { look: LOOKS.stale, text: ageText(time, "old", syncedAt, now) };
  }
  return { look: LOOKS.fresh, text: t("synced", { age: ageText(time, "ago", syncedAt, now) }) };
}

/** How old the data is, for all apps or for one. The age grows by itself and is not announced. */
export function FreshnessIndicator(props: FreshnessIndicatorProps) {
  const { state, progress, onOpen, iconOnly, isInTopBar, className } = props;
  const { look, text } = useSignal(props);
  const isIconOnly = Boolean(iconOnly) && !(state === "syncing" && progress);

  const content = (
    <Badge
      data-slot="freshness-indicator"
      className={cn(
        "tabular-nums",
        look.className,
        isIconOnly && "size-7 px-0",
        isInTopBar && "@max-2xs:size-7 @max-2xs:px-0 @max-2xs:[&_svg]:size-4",
        !onOpen && className,
      )}
    >
      <look.icon
        aria-hidden="true"
        className={cn(isIconOnly && "size-4", state === "syncing" && "animate-spin")}
      />
      {!isIconOnly && (isInTopBar ? <span className="@max-2xs:sr-only">{text}</span> : text)}
    </Badge>
  );

  if (!onOpen) return content;
  if (!isIconOnly) {
    return (
      <Button
        variant="ghost"
        size={iconOnly ? "lg" : "sm"}
        aria-haspopup="dialog"
        onClick={onOpen}
        className={cn("px-2", className)}
      >
        {content}
      </Button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label={text}
          aria-haspopup="dialog"
          onClick={onOpen}
          className={className}
        >
          {content}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}
