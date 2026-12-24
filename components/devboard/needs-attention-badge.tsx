import { CircleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface NeedsAttentionBadgeProps {
  /** At most 60 characters: "PR #42 has waited 10 days". */
  reason: string;
  /** In a card. In a table only screen readers get the reason. */
  showReason?: boolean;
  className?: string;
}

/** The flag of an app with items that waited too long. A failed sync is a `FreshnessIndicator`. */
export function NeedsAttentionBadge({
  reason,
  showReason = false,
  className,
}: NeedsAttentionBadgeProps) {
  const t = useTranslations("attention");

  return (
    <span
      data-slot="needs-attention-badge"
      className={cn("relative inline-flex flex-wrap items-center gap-x-2 gap-y-1", className)}
    >
      <Badge variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        {t("needsAttention")}
      </Badge>{" "}
      <span className={showReason ? "text-xs wrap-anywhere" : "sr-only"}>{reason}</span>
    </span>
  );
}
