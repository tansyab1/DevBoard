import { OctagonAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type MouseEvent, type RefObject, useEffect, useRef, useState } from "react";
import { Alert, AlertActions, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { type PurgeEnd, usePurge } from "./purge";

/** The second press of a double tap on "Purge data…" can land on the button that confirms. */
const DOUBLE_TAP_MS = 500;

/** Nothing was done for sure, and the next request can end otherwise. */
const canTryAgain = (end: PurgeEnd) =>
  end === "rolledBack" || (typeof end === "object" && end.refusal === "rate_limited");

export interface PurgeDialogProps {
  readonly app: { readonly id: string; readonly owner: string; readonly name: string };
  /** The purge has ended, whatever it did. It is told also when the owner has left the page. */
  readonly onEnd: (end: PurgeEnd) => void;
  /** The dialog has gone. The caller sets the focus. */
  readonly onClosed: () => void;
}

/** Asks before it deletes all data of one hidden app (R-008), and finds out how that ended (R-009). */
export function PurgeDialog({ app, onEnd, onClosed }: PurgeDialogProps) {
  const t = useTranslations();
  const [isOpen, setIsOpen] = useState(true);
  const { end, isPending, isChecking, purge, checkAgain } = usePurge(app, (how) => {
    onEnd(how);
    if (how === "purged") setIsOpen(false);
  });
  const message = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const name = `${app.owner}/${app.name}`;

  const openedAt = useRef(0);
  useEffect(() => {
    openedAt.current = performance.now();
  }, []);
  const confirm = ({ detail, nativeEvent }: MouseEvent) => {
    // A key and a screen reader count no presses, and they must first go to the button.
    const isPointer = detail > 0;
    // The time of the press, on the same clock: a slow page can handle it much later. Not the `timeStamp` of React,
    // which takes another clock at 0.
    if (isPointer && nativeEvent.timeStamp - openedAt.current < DOUBLE_TAP_MS) return;
    purge();
  };

  // A button that was pressed in the message goes with it, and the focus would go too.
  useEffect(() => (isPending ? action : message).current?.focus(), [isPending]);

  return (
    <AlertDialog open={isOpen} onOpenChange={setIsOpen} locked={isPending}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            {t("settings.purgeDialog.title", { app: name })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t("settings.purgeDialog.body")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogBody>
          <div role="status">
            {isPending && (
              // The button says "Purging…" to the eye.
              <p className={isChecking ? undefined : "sr-only"}>
                {t(isChecking ? "settings.purgeDialog.checking" : "settings.purgeDialog.pending")}
              </p>
            )}
            {end !== null && end !== "purged" && (
              <EndMessage
                messageRef={message}
                end={end}
                onTryAgain={purge}
                onCheckAgain={checkAgain}
              />
            )}
          </div>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {t(end === null || canTryAgain(end) ? "common.cancel" : "common.close")}
          </AlertDialogCancel>
          {end === null && (
            <AlertDialogAction
              ref={action}
              variant="destructive"
              loading={isPending}
              onClick={confirm}
            >
              {t(isPending ? "settings.purgeDialog.pending" : "settings.purgeDialog.confirm")}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

interface EndMessageProps {
  readonly messageRef: RefObject<HTMLDivElement | null>;
  readonly end: Exclude<PurgeEnd, "purged">;
  readonly onTryAgain: () => void;
  readonly onCheckAgain: () => void;
}

/** Says why the app was not purged, or that nobody knows. It takes the focus, and its parent announces it. */
function EndMessage({ messageRef, end, onTryAgain, onCheckAgain }: EndMessageProps) {
  const t = useTranslations();
  const texts = {
    visible: t("settings.purgeDialog.visibleAgain"),
    rolledBack: t("settings.purgeDialog.notPurged"),
    unknown: t("settings.purgeDialog.unknown"),
  };
  const isRefusal = typeof end === "object";
  const isFailure = isRefusal || end === "rolledBack";
  const Icon = isFailure ? OctagonAlertIcon : TriangleAlertIcon;

  return (
    <Alert
      ref={messageRef}
      {...(isFailure
        ? { variant: "destructive", announce: false }
        : { variant: "warning", role: undefined })}
      tabIndex={-1}
    >
      <Icon aria-hidden="true" />
      <AlertDescription>
        <p>{isRefusal ? t(`problem.${end.refusal}`) : texts[end]}</p>
      </AlertDescription>
      {(canTryAgain(end) || end === "unknown") && (
        <AlertActions>
          <Button
            variant="link"
            size="sm"
            className="max-md:h-(--density-control-lg)"
            onClick={canTryAgain(end) ? onTryAgain : onCheckAgain}
          >
            {t(canTryAgain(end) ? "common.tryAgain" : "common.checkAgain")}
          </Button>
        </AlertActions>
      )}
    </Alert>
  );
}
