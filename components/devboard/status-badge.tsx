import {
  ArchiveIcon,
  HammerIcon,
  LightbulbIcon,
  type LucideIcon,
  RocketIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const ICONS = {
  idea: LightbulbIcon,
  building: HammerIcon,
  released: RocketIcon,
  maintained: ShieldCheckIcon,
  archived: ArchiveIcon,
} as const satisfies Record<string, LucideIcon>;

export type AppStatus = keyof typeof ICONS;

export interface StatusBadgeProps {
  status: AppStatus;
  /** Without it, nothing is said about the source. */
  source?: "derived" | "config";
  /** S3: always names the source, in words. Otherwise only a status set by `.devboard.yml` does. */
  showSource?: boolean;
  className?: string;
}

/** The status of an app. The state of its sync is a `FreshnessIndicator`. */
export function StatusBadge({ status, source, showSource = false, className }: StatusBadgeProps) {
  const t = useTranslations("status");
  const Icon = ICONS[status];
  const badge = (
    <Badge variant={`status-${status}`}>
      <Icon aria-hidden="true" />
      {t(status)}
    </Badge>
  );
  const hasNote = source === "config" || (source === "derived" && showSource);

  return (
    <span
      data-slot="status-badge"
      className={cn(
        "inline-flex",
        showSource ? "flex-wrap items-center gap-x-2 gap-y-1" : "flex-col items-start gap-0.5",
        className,
      )}
    >
      {badge}
      {/* The space parts the two texts for a screen reader. */}
      {hasNote && " "}
      {hasNote && (showSource ? <SourceInWords source={source} /> : <SourceFile />)}
    </span>
  );
}

// Each note reads only its own part of the catalogue, so a client page sends only what it shows.

function SourceInWords({ source }: { source: "derived" | "config" }) {
  const t = useTranslations("appDetail.header");
  return (
    <span className="text-xs text-muted-foreground">
      {source === "config" ? t("setInConfig") : t("derived")}
    </span>
  );
}

function SourceFile() {
  const t = useTranslations("overview.row");
  return (
    <span className="text-xs text-muted-foreground">
      <span className="sr-only">{t("statusSetIn")}</span>{" "}
      <span className="font-mono">{t("configFile")}</span>
    </span>
  );
}
