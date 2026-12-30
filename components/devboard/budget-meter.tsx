"use client";

import {
  CirclePauseIcon,
  CircleQuestionMarkIcon,
  type LucideIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { components } from "@/platform/http/api-types.gen";

type Budget = components["schemas"]["RateLimits"];

export interface BudgetMeterProps {
  /** From `GET /v1/rate-limits`, and undefined while it loads. The state is never worked out here. */
  budget: Budget | undefined;
  /** Reads the budget again. */
  onRetry: () => void;
}

/** The use of GitHub's limits against the cap of 50% (R-045). Needs `common`, `settings` and `sync`. */
export function BudgetMeter({ budget, onRetry }: BudgetMeterProps) {
  const t = useTranslations();
  const region = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const reading = budget?.state === "unavailable" ? null : budget?.tighter;

  return (
    <div
      ref={region}
      data-slot="budget-meter"
      role="group"
      aria-labelledby={labelId}
      aria-busy={!budget}
      tabIndex={-1}
      className="grid gap-2"
    >
      <p id={labelId} className="font-medium">
        {t("settings.budget.heading")}
      </p>
      {!budget && (
        <>
          <Skeleton className="h-2" />
          <Skeleton className="max-w-96" />
        </>
      )}
      {budget && reading && <Reading {...budget} tighter={reading} labelId={labelId} />}
      {budget && !reading && (
        <>
          <Note icon={CircleQuestionMarkIcon}>{t("settings.budget.unavailable")}</Note>
          <Button
            variant="outline"
            size="sm"
            className="min-w-0 max-md:h-(--density-control-lg) md:justify-self-start"
            onClick={() => {
              // The button is about to go, and the focus would go with it.
              region.current?.focus();
              onRetry();
            }}
          >
            <RotateCcwIcon aria-hidden="true" />
            {t("common.tryAgain")}
          </Button>
        </>
      )}
    </div>
  );
}

type ReadingProps = Pick<Budget, "state" | "resumesAt"> & {
  tighter: NonNullable<Budget["tighter"]>;
  labelId: string;
};

/** The limit with the higher share, with its real number, because GitHub gives different ones. */
function Reading({ state, resumesAt, tighter, labelId }: ReadingProps) {
  const t = useTranslations();
  const { used, limit, share } = tighter;
  const resetsAt = new Date(tighter.resetAt);
  const textId = useId();

  return (
    <>
      <Progress
        variant="budget"
        aria-labelledby={labelId}
        aria-describedby={textId}
        value={share * 100}
      />
      <p id={textId} className="tabular-nums">
        {t("settings.budget.usage", { used, limit, share, resetsAt })}
      </p>
      {state === "near_cap" && (
        <Note icon={TriangleAlertIcon} isWarning>
          {t("settings.budget.nearCap")}
        </Note>
      )}
      {state === "paused" && (
        <Note icon={CirclePauseIcon} isWarning>
          {t("sync.pausedForBudget", { resumesAt: resumesAt ? new Date(resumesAt) : resetsAt })}
        </Note>
      )}
    </>
  );
}

type NoteProps = { icon: LucideIcon; isWarning?: boolean; children: string };

function Note({ icon: Icon, isWarning = false, children }: NoteProps) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 text-muted-foreground",
        isWarning && "font-medium text-warning-foreground",
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
