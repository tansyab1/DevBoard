"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLinkIcon, RotateCcwIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { ageText, type AgeStyle } from "@/lib/datetime/age";
import { useServerNow } from "@/lib/datetime/server-clock-provider";
import { githubPage } from "@/lib/github-addresses";
import { cn } from "@/lib/utils";
import type { components } from "@/platform/http/api-types.gen";
import { callApi } from "@/platform/http/client";

type Breakdown = components["schemas"]["AttentionBreakdown"];
type Line = Breakdown["lines"][number];

export interface AttentionScoreProps {
  appId: string;
  score: number;
  /** Adds the meter, which is full at this score. Without it the text is "Score 6". */
  highestScore?: number | undefined;
  /** The breakdown has another score, so `score` is old. Pass a function that stays the same. */
  onOtherScore?: () => void;
  className?: string;
}

/**
 * The score of an app. A press, and not hover, opens what it is made of (R-014). The breakdown is loaded
 * then, and again when the score has changed.
 */
export function AttentionScore({
  appId,
  score,
  highestScore,
  onOtherScore,
  className,
}: AttentionScoreProps) {
  const t = useTranslations("attention");
  const [isOpen, setIsOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const hasMeter = highestScore !== undefined;
  const name = t("scoreName", { score });

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          aria-label={name}
          className={cn(
            // 44 px below 768 px, where it stands in a card (accessibility.md §2).
            "h-(--density-control-lg) gap-2 px-1.5 text-sm font-semibold tabular-nums md:h-(--density-control-xs)",
            score === 0 && "font-normal text-muted-foreground",
            className,
          )}
        >
          {hasMeter ? score : t("score", { score })}
          {hasMeter && (
            <span aria-hidden="true" className="w-12">
              <Progress size="sm" aria-label={name} value={score} max={Math.max(highestScore, 1)} />
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent ref={content} variant="breakdown" align="start">
        <PopoverTitle>{t("breakdownHeading")}</PopoverTitle>
        <LoadedBreakdown
          appId={appId}
          score={score}
          onOtherScore={onOtherScore}
          // The button is about to go, and the focus would go with it.
          onRetry={() => content.current?.focus()}
        />
      </PopoverContent>
    </Popover>
  );
}

interface LoadedBreakdownProps {
  readonly appId: string;
  readonly score: number;
  readonly onOtherScore: (() => void) | undefined;
  readonly onRetry: () => void;
}

function LoadedBreakdown({ appId, score, onOtherScore, onRetry }: LoadedBreakdownProps) {
  const t = useTranslations();
  const { data, isFetching, refetch } = useQuery({
    queryKey: ["attention", appId, score],
    queryFn: async ({ signal }) => {
      const answer = await callApi("get", "/api/v1/apps/{appId}/attention", {
        path: { appId },
        signal,
      });
      return answer.data;
    },
  });
  const isOld = data !== undefined && data.score !== score;

  // Once for a score, or a disagreement that stays would ask without end.
  const reported = useRef<number>(undefined);

  useEffect(() => {
    if (!isOld || reported.current === score) return;
    reported.current = score;
    onOtherScore?.();
  }, [isOld, onOtherScore, score]);

  return (
    <div aria-busy={!data && isFetching} className="flex flex-col gap-2">
      {data && <Lines breakdown={data} />}
      {!data && isFetching && <Skeleton />}
      {!data && !isFetching && (
        <>
          <p role="alert">{t("attention.breakdownFailed")}</p>
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              onRetry();
              void refetch();
            }}
          >
            <RotateCcwIcon aria-hidden="true" />
            {t("common.retry")}
          </Button>
        </>
      )}
    </div>
  );
}

function Lines({ breakdown: { isArchived, lines } }: { breakdown: Breakdown }) {
  const t = useTranslations("attention");
  if (isArchived) return <p>{t("archived")}</p>;
  if (lines.length === 0) return <p>{t("nothing")}</p>;

  return (
    <ul className="flex flex-col gap-1">
      {lines.map((line) => (
        // `relative` keeps the hidden text inside the box that scrolls.
        <li key={`${line.rule} ${line.itemNumber}`} className="relative wrap-anywhere">
          <LineText line={line} />
        </li>
      ))}
    </ul>
  );
}

/** "+5 PR #42 waiting 10 d", with "10 days" for screen readers. */
function LineText({ line }: { line: Line }) {
  const t = useTranslations();
  const lineText = useLineText(line);
  const address = line.url && githubPage(line.url);
  const text = (
    <>
      <span aria-hidden="true">{lineText("short")}</span>
      <span className="sr-only">{lineText("long")}</span>
    </>
  );
  if (!address) return text;

  return (
    <a
      href={address}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-block min-h-6 py-0.5 text-primary underline-offset-4 hover:underline"
    >
      {text} <ExternalLinkIcon aria-hidden="true" className="inline size-3.5" />{" "}
      <span className="sr-only">{t("common.opensGithub")}</span>
    </a>
  );
}

function useLineText({ rule, points, itemNumber, waitingSince }: Line) {
  const t = useTranslations("attention");
  const timeText = useTranslations("time");
  const now = useServerNow();

  return (style: AgeStyle) => {
    // Rules about the app itself have no item and take no arguments.
    const item = {
      number: String(itemNumber),
      duration: waitingSince ? ageText(timeText, style, new Date(waitingSince), now) : "",
    };
    return t("line", { points, reason: t(`rules.${rule}`, item) });
  };
}
