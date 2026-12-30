import { CircleXIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef } from "react";
import { Alert, AlertActions, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { focusHeading } from "../list/rows-in-page";

export interface LoadFailureProps {
  isRetrying: boolean;
  onRetry: () => void;
}

/** The items below it, if there are any, are those from before. */
export function LoadFailure({ isRetrying, onRetry }: LoadFailureProps) {
  const t = useTranslations();
  const alertRef = useRef<HTMLDivElement>(null);

  // The button goes away with the message, and the focus would go with it.
  useLayoutEffect(() => {
    const alert = alertRef.current;
    return () => {
      if (!alert?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (document.activeElement === document.body) focusHeading();
      });
    };
  }, []);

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
