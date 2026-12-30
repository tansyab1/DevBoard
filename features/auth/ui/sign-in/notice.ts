import { onlyCookie } from "../../domain/cookie";

/** What S0 says above the button about something that ended just before. */
export type Notice = "failed" | "deleted" | "signedOutEverywhere";

/**
 * "Sign out everywhere" sets this cookie for 60 seconds (R-046). Write it with `setCookie()` of the domain:
 * the prefix and the flags belong to what is read here.
 */
export const SIGNED_OUT_NOTICE = { cookie: "devboard_signed_out", value: "all" } as const;

/**
 * Chooses the notice, or none. The address only selects one of our texts and is never shown. It cannot claim
 * that every session has ended: that needs the cookie, which only the server can set.
 */
export function noticeFor(
  query: Readonly<Record<string, string | string[] | undefined>>,
  cookieHeader: string | null,
  appUrl: string,
): Notice | undefined {
  if (query.error === "sign_in_failed") return "failed";
  if (query.deleted === "1") return "deleted";
  const isSignedOut =
    query.signedOut === "all" &&
    onlyCookie(cookieHeader, SIGNED_OUT_NOTICE.cookie, appUrl) === SIGNED_OUT_NOTICE.value;
  return isSignedOut ? "signedOutEverywhere" : undefined;
}
