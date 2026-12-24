import type { Formats } from "next-intl";
import type { Messages } from "./messages.gen";

/**
 * Decides how messages print dates and numbers. The approved texts have the day before the month
 * ("23 Dec 2026, 13:02 GMT+7"), which plain `en` does not. The page itself has `lang="en"`.
 */
export const LOCALE = "en-GB";

/** The zone of the first render. In the browser, `IntlProvider` takes the zone of the browser. */
export const SERVER_TIME_ZONE = "UTC";

/** Named formats of the messages: `{at, date, day}`, `{at, time, clock}`, `{at, date, moment}`. */
export const FORMATS = {
  dateTime: {
    day: { day: "numeric", month: "short", year: "numeric" },
    clock: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
    moment: {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
    },
  },
} as const satisfies Formats;

/** Lets the type check refuse an unknown key, and a missing or wrong argument (NR-018). */
declare module "next-intl" {
  interface AppConfig {
    Locale: typeof LOCALE;
    Messages: Messages;
    Formats: typeof FORMATS;
  }
}
