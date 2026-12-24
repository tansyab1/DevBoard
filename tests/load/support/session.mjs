/* For k6 only: the address of the stack and a signed-in owner. */
/* global __ENV */
import { fail } from "k6";
import http from "k6/http";

const SESSION_COOKIE = "__Host-devboard_session";

/** The stack that run.ts has started. No other address can be given, and k6 refuses to leave this machine. */
export const APP_URL = __ENV.APP_URL ?? "";

/**
 * Signs in through the fake GitHub. Call it once, in `setup()`, and give the result to `asOwner()`: an
 * address may sign in only a few times a minute.
 */
export function signIn() {
  http.get(`${APP_URL}/auth/github/start`);
  const [session] = http.cookieJar().cookiesForURL(APP_URL)[SESSION_COOKIE] ?? [];
  return session ?? fail("The sign-in gave no session.");
}

/**
 * The parameters of a measured request. Only 2xx is a success: a redirect to the sign-in page must not
 * count as a fast answer.
 *
 * @param {string} session
 * @param {"read" | "write"} kind
 */
export const asOwner = (session, kind) => ({
  headers: {
    Cookie: `${SESSION_COOKIE}=${session}`,
    "Content-Type": "application/json",
    Origin: APP_URL,
  },
  tags: { kind },
  redirects: 0,
  responseCallback: http.expectedStatuses({ min: 200, max: 299 }),
});
