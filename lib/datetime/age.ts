import type { useTranslations } from "next-intl";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** From here on an age is given in weeks (ux-spec.md, "Numbers & dates"). */
const WEEKS_FROM = 14 * DAY;
/** Data is stale when it is older than this. Data of exactly this age is fresh (R-036). */
const FRESH_FOR = 30 * MINUTE;

/** Translator of the namespace `time`, from `useTranslations("time")` or `getTranslations("time")`. */
export type TimeTranslator = ReturnType<typeof useTranslations<"time">>;

/** "4 min ago", "42 min old", and the bare "3 d" and "3 days" for "waiting 3 d" and its name. */
export type AgeStyle = "ago" | "old" | "short" | "long";

/** Time from `at` to `now`. The clocks of two machines differ, so a future date counts as now. */
const ageOf = (at: Date, now: number) => Math.max(0, now - at.getTime());

function largestUnit(age: number) {
  if (age < HOUR) return { unit: "minutes", count: Math.floor(age / MINUTE) } as const;
  if (age < DAY) return { unit: "hours", count: Math.floor(age / HOUR) } as const;
  if (age < WEEKS_FROM) return { unit: "days", count: Math.floor(age / DAY) } as const;
  return { unit: "weeks", count: Math.floor(age / WEEK) } as const;
}

/**
 * Age of `at` in its largest unit, rounded down. `now` is the time of the server: `useServerNow()`
 * in the browser, or the time of the answer on the server.
 */
export function ageText(t: TimeTranslator, style: AgeStyle, at: Date, now: number): string {
  const age = ageOf(at, now);
  if (age < MINUTE) {
    if (style === "ago" || style === "old") return t("justNow");
    if (style === "short") return t("short.seconds", { count: Math.floor(age / SECOND) });
  }
  const { unit, count } = largestUnit(age);
  return t(`${style}.${unit}`, { count });
}

export const isStale = (at: Date, now: number): boolean => ageOf(at, now) > FRESH_FOR;
