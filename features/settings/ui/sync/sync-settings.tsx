"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { BudgetMeter } from "@/components/devboard/budget-meter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type { components } from "@/platform/http/api-types.gen";
import { IntervalSelect } from "./interval-select";
import { Part } from "./part";
import { useRateLimits, useSettings } from "./queries";
import { WebhookStatus } from "./webhook-status";

/** When the budget cannot be read, also by DevBoard itself. The meter then says that it is unavailable. */
const NO_BUDGET: components["schemas"]["RateLimits"] = {
  ...{ state: "unavailable", tighter: null, limits: [], resumesAt: null },
};

/**
 * Whether the first answer is a failure, or cannot come because the browser is offline. This stays so while
 * the page asks again, or each time the focus would go with the button.
 */
const isWithoutAnswer = ({
  data,
  isFetched,
  isPaused,
}: Pick<UseQueryResult, "data" | "isFetched" | "isPaused">) =>
  data === undefined && (isFetched || isPaused);

/** Settings › Sync (R-045). Needs `common`, `settings`, `sync` and `time`. */
export function SyncSettings() {
  const t = useTranslations("settings");
  const settings = useSettings();
  const { data } = settings;
  const limits = useRateLimits();
  const controlId = useId();

  const hasFailed = isWithoutAnswer(settings);
  const state = { isLoading: !data && !hasFailed, onRetry: () => void settings.refetch() };

  return (
    <Card>
      <CardHeader>
        <CardTitle headingLevel={2}>{t("sync.heading")}</CardTitle>
        <CardDescription>{t("sync.description")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-8">
        <Part
          {...state}
          label={(id) => (
            <Label id={id} htmlFor={controlId}>
              {t("sync.interval")}
            </Label>
          )}
          failure={hasFailed ? t("loadFailed") : undefined}
        >
          {data ? (
            <IntervalSelect id={controlId} minutes={data.syncIntervalMinutes} />
          ) : (
            <>
              <Skeleton className="w-[min(100%,--spacing(40))]" />
              <Skeleton
                variant="block"
                className="h-(--density-control-lg) md:h-(--density-control-md) md:w-40"
              />
            </>
          )}
        </Part>
        <BudgetMeter
          budget={limits.data ?? (isWithoutAnswer(limits) ? NO_BUDGET : undefined)}
          onRetry={() => void limits.refetch()}
        />
        <Part
          {...state}
          label={(id) => (
            <p id={id} className="font-medium">
              {t("sync.webhooks")}
            </p>
          )}
          failure={hasFailed ? t("sync.webhooksFailed") : undefined}
        >
          {data ? <WebhookStatus {...data.webhooks} /> : <Skeleton className="max-w-96" />}
        </Part>
      </CardContent>
    </Card>
  );
}
