"use client";

import { useFormatter, useTranslations } from "next-intl";
import { DateTimeText } from "@/components/devboard/date-time-text";
import { ageText } from "@/lib/datetime/age";
import { useServerNow } from "@/lib/datetime/server-clock-provider";

/** "opened 5 h ago · 23 Dec 2026, 13:02 GMT+7". The date waits for the time zone of the browser. */
export function OpenedAt({ at }: { at: Date }) {
  const t = useTranslations("appDetail.community");
  const time = useTranslations("time");
  const formatter = useFormatter();
  const text = t("opened", { age: ageText(time, "ago", at, useServerNow()), at });
  const [before, after] = text.split(formatter.dateTime(at, "moment"));
  return (
    <span className="min-w-0">
      {before}
      {/* It goes to the next line as a whole, and only then breaks: large text makes it wider than a phone. */}
      <DateTimeText at={at} className="inline-block whitespace-normal" />
      {after}
    </span>
  );
}
