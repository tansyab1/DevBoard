import { TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { ConfigWarning } from "../application";

/** What is wrong in the `.devboard.yml` of an app (R-012). The key in it comes from the file. */
export function ConfigWarningAlert({ warning }: { warning: ConfigWarning }) {
  const t = useTranslations("appDetail.config");
  return (
    <Alert variant="warning">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertDescription className="wrap-anywhere">{textOf(warning, t)}</AlertDescription>
    </Alert>
  );
}

function textOf(
  warning: ConfigWarning,
  t: ReturnType<typeof useTranslations<"appDetail.config">>,
): string {
  switch (warning.code) {
    case "unknown_key":
      return t("unknownKey", { line: String(warning.line), key: warning.key });
    case "invalid_status":
      return t("invalidStatus", { line: String(warning.line) });
    case "invalid_link":
      return t("invalidLink", { line: String(warning.line) });
    case "too_large":
      return t("tooLarge");
    case "failed":
      return warning.line === undefined
        ? t("invalid")
        : t("invalidAtLine", { line: String(warning.line) });
  }
}
