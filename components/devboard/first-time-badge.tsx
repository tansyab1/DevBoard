import { SparklesIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";

/** Marks the first contribution of a person to a repository. The label is never shortened. */
export function FirstTimeBadge() {
  const t = useTranslations("contributor");

  return (
    <Badge variant="info">
      <SparklesIcon aria-hidden="true" />
      {t("firstTime")}
    </Badge>
  );
}
