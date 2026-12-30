import { CircleXIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { Alert, AlertActions, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useFocusInstead } from "../list/use-focus-instead";

export interface LoadFailureProps {
  isRetrying: boolean;
  onRetry: () => void;
}

/** The items below it, if there are any, are those from before. */
export function LoadFailure({ isRetrying, onRetry }: LoadFailureProps) {
  const t = useTranslations();
  const alertRef = useRef<HTMLDivElement>(null);

  useFocusInstead(alertRef);

  return (
    <Alert ref={alertRef} variant="destructive" announce>
      <CircleXIcon aria-hidden="true" />
      <AlertDescription>{t("inbox.loadFailed")}</AlertDescription>
      <AlertActions>
        <Button variant="link" size="sm" className="px-0" loading={isRetrying} onClick={onRetry}>
          {t("common.retry")}
        </Button>
      </AlertActions>
    </Alert>
  );
}
