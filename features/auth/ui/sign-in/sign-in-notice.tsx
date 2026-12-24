import { CircleAlertIcon, CircleCheckIcon, ExternalLinkIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Alert, AlertActions, AlertDescription } from "@/components/ui/alert";
import type { Notice } from "./notice";

/** Where GitHub lists the Apps of the signed-in account. */
const GITHUB_APP_SETTINGS = "https://github.com/settings/installations";

/** One message above the button. The page moves the focus to it. */
export function SignInNotice({ id, notice }: { id: string; notice: Notice }) {
  const t = useTranslations();

  if (notice === "failed") {
    return (
      <Alert id={id} tabIndex={-1} variant="destructive" announce>
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>{t("signIn.failed")}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert id={id} tabIndex={-1} variant="info">
      <CircleCheckIcon aria-hidden="true" />
      <AlertDescription>{t(`signIn.${notice}`)}</AlertDescription>
      {notice === "deleted" && (
        <AlertActions>
          <a
            href={GITHUB_APP_SETTINGS}
            target="_blank"
            rel="noopener noreferrer"
            className="py-0.5 font-medium"
          >
            {t("common.openGithubAppSettings")}
            <ExternalLinkIcon
              aria-hidden="true"
              className="ms-1.5 inline size-3 align-baseline"
            />{" "}
            <span className="sr-only">{t("common.opensGithub")}</span>
          </a>
        </AlertActions>
      )}
    </Alert>
  );
}
