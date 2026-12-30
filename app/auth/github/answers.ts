import "server-only";
import { endedAttemptCookie, refusedCookie } from "@/features/auth/domain/attempt";
import { setCookie } from "@/features/auth/domain/cookie";
import { sessionCookie } from "@/features/auth/domain/session";
import type { SignInResult } from "@/features/auth/application/sign-in";
import { SIGNED_OUT_NOTICE } from "@/features/auth/ui/sign-in/notice";

/** Every place in DevBoard where a sign-in can end. Nothing in a request chooses another one. */
type Target = "/" | "/onboarding" | "/access-denied" | typeof FAILED;
const FAILED = "/sign-in?error=sign_in_failed";

/** 303 to an address, with these values of `Set-Cookie`. */
function redirect(location: string, cookies: readonly string[]): Response {
  const headers = new Headers({ Location: location });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

/**
 * For a request that opens no page, such as an image on another site. It ends no attempt and sets no cookie.
 * The contract has only 303, 421 and 429. A person who follows a link from elsewhere can start here.
 */
export const noPageOpened = (): Response => redirect("/sign-in", []);

/** To GitHub, with the cookie of the attempt. `address` comes from `beginSignIn()`. */
export const toGithub = (address: string, cookie: string): Response => redirect(address, [cookie]);

/** The end of an attempt, which cannot be used again. */
const end = (target: Target, appUrl: string, ...cookies: string[]): Response =>
  redirect(target, [endedAttemptCookie(appUrl), ...cookies]);

/** Ends the notice of "Sign out everywhere": from here on it is no longer true that every session has ended. */
const endedNoticeCookie = (appUrl: string): string =>
  setCookie(SIGNED_OUT_NOTICE.cookie, "", 0, appUrl);

/** The same page for every reason. The reason is only in the log. */
export const signInFailed = (appUrl: string): Response => end(FAILED, appUrl);

export function answerTo(result: SignInResult, appUrl: string): Response {
  switch (result.outcome) {
    case "signed_in":
      return end(
        result.isImported ? "/" : "/onboarding",
        appUrl,
        sessionCookie(result.token, appUrl),
        endedNoticeCookie(appUrl),
      );
    case "other_account":
      return end("/access-denied", appUrl, refusedCookie(result.account, appUrl));
    case "failed":
      // An answer that is not for the open attempt must not end it: any site can send the browser here.
      return result.endsAttempt ? signInFailed(appUrl) : redirect(FAILED, []);
  }
}
