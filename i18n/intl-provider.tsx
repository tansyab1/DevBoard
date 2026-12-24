"use client";

import { type AbstractIntlMessages, NextIntlClientProvider } from "next-intl";
import { type ReactNode, useSyncExternalStore } from "react";
import { FORMATS, LOCALE, SERVER_TIME_ZONE } from "./config";

const subscribeToNothing = () => () => undefined;
const browserTimeZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;
const serverTimeZone = () => SERVER_TIME_ZONE;

/**
 * Locale, formats and time zone of client components. The server does not know the zone of the
 * browser, so the first render uses UTC and the page prints local times after hydration.
 *
 * `messages` is `null` on purpose at the root: without it next-intl sends the whole catalogue.
 */
export function IntlProvider({
  messages,
  children,
}: {
  messages: AbstractIntlMessages | null;
  children?: ReactNode;
}) {
  const timeZone = useSyncExternalStore(subscribeToNothing, browserTimeZone, serverTimeZone);

  return (
    <NextIntlClientProvider
      locale={LOCALE}
      formats={FORMATS}
      timeZone={timeZone}
      messages={messages}
    >
      {children}
    </NextIntlClientProvider>
  );
}
