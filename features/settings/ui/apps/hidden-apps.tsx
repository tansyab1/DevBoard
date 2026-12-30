import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { AppRows, useRowFocus } from "./app-rows";
import type { PurgeEnd } from "./purge";
import { PurgeDialog } from "./purge-dialog";
import { changePurged, usePurged, useReadmit } from "./purged";
import { type Listed, Section } from "./section";

export interface HiddenApp {
  readonly id: string;
  readonly owner: string;
  readonly name: string;
  /** Not known yet for an app that another tab has just hidden. */
  readonly hiddenAt?: Date | undefined;
  /** What stays of it after a purge. */
  readonly repositoryId?: string | undefined;
}

export interface HiddenAppsProps<App extends HiddenApp> {
  readonly apps: Listed<App>;
  readonly onUnhide: (app: App) => void;
  /** Takes the app off the list at once. */
  readonly onPurged: (app: App) => void;
  /** The app is not what the list says, or nobody knows. Both lists have to load again. */
  readonly onOutdated: () => void;
}

const keyOfPurged = (repositoryId: string) => `purged-${repositoryId}`;

/** The hidden apps, with "Unhide" and "Purge data…", and the repositories that were purged (R-007, R-008). */
export function HiddenApps<App extends HiddenApp>({
  apps,
  onUnhide,
  onPurged,
  onOutdated,
}: HiddenAppsProps<App>) {
  const t = useTranslations();
  const client = useQueryClient();
  const purged = usePurged();
  const heading = useRef<HTMLHeadingElement>(null);
  /** Kept as it was, because the list can change while the dialog is open. */
  const [toPurge, setToPurge] = useState<App>();
  const opener = useRef<HTMLButtonElement>(null);
  /** Where the focus goes after the dialog, if not back to its button. Without a key, to the heading. */
  const nextFocus = useRef<{ readonly key?: string }>(undefined);

  const hasPurgedFailed = purged.isError && !purged.data;
  const isReady = apps.items !== undefined && purged.data !== undefined;
  const [hidden, ids] = [apps.items ?? [], purged.data ?? []];
  const keys = [...hidden.map(({ id }) => id), ...ids.map(keyOfPurged)];
  const { region, focusRow, leaveRow } = useRowFocus(keys, heading);

  const endPurge = (app: App, end: PurgeEnd) => {
    // The row of the app goes in both cases. In every other one, the lists say what is so.
    if (end === "purged" || end === "visible") nextFocus.current = {};
    if (end !== "purged") return onOutdated();
    const { repositoryId } = app;
    if (repositoryId !== undefined) {
      changePurged(client, (known) => [...new Set([...known, repositoryId])]);
      nextFocus.current = { key: keyOfPurged(repositoryId) };
    }
    toast.success(t("settings.purgeDialog.done", { app: `${app.owner}/${app.name}` }));
    onPurged(app);
  };

  return (
    <Section
      title={t("settings.apps.hidden")}
      count={isReady ? keys.length : undefined}
      headingRef={heading}
      state={{
        hasFailed: apps.hasFailed || hasPurgedFailed,
        onRetry: () => {
          if (apps.hasFailed) apps.onRetry();
          if (hasPurgedFailed) void purged.refetch();
        },
      }}
    >
      {(headingId) => (
        <div ref={region}>
          {keys.length === 0 ? (
            <p>{t("settings.apps.noHidden")}</p>
          ) : (
            <AppRows
              labelledBy={headingId}
              columns={{ app: t("settings.apps.app"), actions: t("settings.apps.actions") }}
              rows={[
                ...hidden.map((app) => {
                  const name = `${app.owner}/${app.name}`;
                  const { hiddenAt } = app;
                  return {
                    key: app.id,
                    name,
                    detail: hiddenAt && <State>{t("settings.apps.hiddenOn", { hiddenAt })}</State>,
                    actions: (
                      <>
                        <Button
                          variant="outline"
                          size="xs"
                          aria-label={t("settings.apps.unhideNamed", { app: name })}
                          onClick={() => {
                            leaveRow(app.id);
                            onUnhide(app);
                          }}
                        >
                          {t("settings.apps.unhide")}
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          aria-label={t("settings.apps.purgeNamed", { app: name })}
                          onClick={({ currentTarget }) => {
                            opener.current = currentTarget;
                            nextFocus.current = undefined;
                            setToPurge(app);
                          }}
                        >
                          {t("settings.apps.purge")}
                        </Button>
                      </>
                    ),
                  };
                }),
                ...ids.map((repositoryId) => ({
                  key: keyOfPurged(repositoryId),
                  name: t("settings.apps.purgedRepository", { repositoryId }),
                  detail: <State>{t("settings.apps.purged")}</State>,
                  actions: (
                    <ReadmitButton
                      repositoryId={repositoryId}
                      onGone={() => leaveRow(keyOfPurged(repositoryId))}
                    />
                  ),
                })),
              ]}
            />
          )}
          {toPurge && (
            <PurgeDialog
              key={toPurge.id}
              app={toPurge}
              onEnd={(end) => endPurge(toPurge, end)}
              onClosed={() => {
                setToPurge(undefined);
                if (nextFocus.current) focusRow(nextFocus.current.key);
                else if (opener.current?.isConnected) opener.current.focus();
                else focusRow(undefined);
              }}
            />
          )}
        </div>
      )}
    </Section>
  );
}

const State = ({ children }: { children: string }) => (
  <span className="block text-xs font-normal text-muted-foreground">{children}</span>
);

function ReadmitButton({ repositoryId, onGone }: { repositoryId: string; onGone: () => void }) {
  const t = useTranslations("settings.apps");
  const { readmit, isPending } = useReadmit(repositoryId, onGone);
  return (
    <Button
      variant="outline"
      size="xs"
      aria-label={t("readmitNamed", { repositoryId })}
      loading={isPending}
      onClick={readmit}
    >
      {t("readmit")}
    </Button>
  );
}
