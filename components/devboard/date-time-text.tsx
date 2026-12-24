"use client";

import { useFormatter, useTranslations } from "next-intl";
import { ageText } from "@/lib/datetime/age";
import { useServerNow } from "@/lib/datetime/server-clock-provider";
import { useIsHydrated } from "@/lib/datetime/use-is-hydrated";
import { cn } from "@/lib/utils";

/**
 * Zone of the hidden text before hydration. Its label "GMT+7" is as wide as that of most zones, so
 * a row of texts wraps in the same place afterwards. "UTC" is narrower.
 */
const PLACEHOLDER_ZONE = "Etc/GMT-7";

/**
 * An absolute date as plain text, in the time zone of the browser: "23 Dec 2026, 13:02 GMT+7".
 *
 * Before hydration that zone is unknown. The text then holds its place but is not visible, so that
 * no one takes the time of another zone for a local one. It never wraps, so its height stays the same.
 */
export function DateTimeText({
  at,
  format = "moment",
  className,
}: {
  at: Date;
  format?: "moment" | "day" | "clock";
  className?: string;
}) {
  const isHydrated = useIsHydrated();
  const formatter = useFormatter();
  // The page around it may already have the local zone when this part hydrates.
  const text = isHydrated
    ? formatter.dateTime(at, format)
    : formatter.dateTime(at, format, { timeZone: PLACEHOLDER_ZONE });

  return (
    <time
      dateTime={at.toISOString()}
      className={cn("whitespace-nowrap", !isHydrated && "invisible", className)}
    >
      {text}
    </time>
  );
}

/**
 * An age that keeps growing: "4 min ago". Screen readers and the tooltip also get the local date.
 * The tooltip must not be the only place of the date: S3 and S4 print it with `DateTimeText`.
 */
export function RelativeTime({ at, className }: { at: Date; className?: string }) {
  const t = useTranslations("time");
  const isHydrated = useIsHydrated();
  const age = ageText(t, "ago", at, useServerNow());

  return (
    <time dateTime={at.toISOString()} className={className}>
      <span aria-hidden="true" title={isHydrated ? t("moment", { at }) : undefined}>
        {age}
      </span>
      <span className="sr-only">{isHydrated ? t("ageAndMoment", { age, at }) : age}</span>
    </time>
  );
}
