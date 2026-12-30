import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { FORMATS, LOCALE } from "@/i18n/config";
import { CATALOGUE } from "@/i18n/catalogue";
import { type AgeStyle, ageText, isStale } from "./age";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

const t = createTranslator({
  locale: LOCALE,
  messages: CATALOGUE,
  namespace: "time",
  formats: FORMATS,
  timeZone: "UTC",
});

const NOW = Date.parse("2026-12-23T06:06:00Z");
const text = (style: AgeStyle, age: number) => ageText(t, style, new Date(NOW - age), NOW);

describe("ageText", () => {
  it.each([
    [0, "just now"],
    [59 * SECOND + 999, "just now"],
    [60 * SECOND, "1 min ago"],
    [4 * MINUTE, "4 min ago"],
    [30 * MINUTE, "30 min ago"],
    [59 * MINUTE + 59 * SECOND, "59 min ago"],
    [60 * MINUTE, "1 h ago"],
    [DAY - 1, "23 h ago"],
    [DAY, "1 d ago"],
    [10 * DAY, "10 d ago"],
    [14 * DAY - 1, "13 d ago"],
    [14 * DAY, "2 wk ago"],
    [104 * WEEK, "104 wk ago"],
    [1_240 * WEEK, "1,240 wk ago"],
  ])("ago: %i ms is %s", (age, expected) => {
    expect(text("ago", age)).toBe(expected);
  });

  it.each([
    [59 * SECOND, "just now"],
    [42 * MINUTE, "42 min old"],
    [3 * HOUR, "3 h old"],
    [3 * DAY, "3 d old"],
    [3 * WEEK, "3 wk old"],
  ])("old: %i ms is %s", (age, expected) => {
    expect(text("old", age)).toBe(expected);
  });

  it.each([
    [0, "0 s"],
    [59 * SECOND, "59 s"],
    [60 * SECOND, "1 min"],
    [31 * HOUR, "1 d"],
    [10 * DAY, "10 d"],
    [14 * DAY, "2 wk"],
  ])("short: %i ms is %s", (age, expected) => {
    expect(text("short", age)).toBe(expected);
  });

  it.each([
    [59 * SECOND, "0 minutes"],
    [60 * SECOND, "1 minute"],
    [HOUR, "1 hour"],
    [3 * DAY, "3 days"],
    [2 * WEEK, "2 weeks"],
  ])("long: %i ms is %s", (age, expected) => {
    expect(text("long", age)).toBe(expected);
  });

  it("shows a date in the future as now, never as a negative age", () => {
    expect(text("ago", -1)).toBe("just now");
    expect(text("old", -3 * DAY)).toBe("just now");
    expect(text("short", -3 * DAY)).toBe("0 s");
  });

  it("counts elapsed hours over a change to summer or winter time", () => {
    // Berlin: 2026-03-29 has 23 hours and 2026-10-25 has 25.
    const age = (from: string, to: string) => ageText(t, "ago", new Date(from), Date.parse(to));

    expect(age("2026-03-29T00:00:00+01:00", "2026-03-30T00:00:00+02:00")).toBe("23 h ago");
    expect(age("2026-10-25T00:00:00+02:00", "2026-10-26T00:00:00+01:00")).toBe("1 d ago");
  });
});

describe("isStale", () => {
  const staleAfter = (age: number) => isStale(new Date(NOW - age), NOW);

  it("exactly 30 minutes is fresh", () => {
    expect(staleAfter(30 * MINUTE)).toBe(false);
  });

  it("more than 30 minutes is stale", () => {
    expect(staleAfter(30 * MINUTE + 1)).toBe(true);
    expect(staleAfter(42 * MINUTE)).toBe(true);
  });

  it("a date in the future is fresh", () => {
    expect(staleAfter(-MINUTE)).toBe(false);
  });
});
