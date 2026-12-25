import { defineRoute } from "@/app/api/_route/define-route";
import { signOutEverywhere } from "@/features/auth/application/sign-out-everywhere";
import { setCookie } from "@/features/auth/domain/cookie";
import { endedSessionCookie } from "@/features/auth/domain/session";
import { endAllSessions, isSessionActive } from "@/features/auth/infrastructure/sessions";
import { SIGNED_OUT_NOTICE } from "@/features/auth/ui/sign-in/notice";
import { getConfig } from "@/platform/config";
import { getWebDatabase } from "@/platform/db";
import { noContent } from "@/platform/http/respond";

/** Long enough for the way to the sign-in page (R-046). */
const NOTICE_SECONDS = 60;

/**
 * "Sign out everywhere" (R-046). The cookies change only once every session has ended, so a browser neither
 * looks signed out nor shows the notice before that.
 */
export const DELETE = defineRoute({
  route: "/api/v1/sessions",
  handler: async ({ headers, requestId }) => {
    const { appUrl, ownerGithubId } = getConfig("web");
    await signOutEverywhere(
      { cookieHeader: headers.get("cookie"), requestId },
      {
        appUrl,
        db: getWebDatabase(),
        isSessionActive: (tx, token) => isSessionActive(tx, token, ownerGithubId),
        endAllSessions,
      },
    );
    const { cookie, value } = SIGNED_OUT_NOTICE;
    return noContent([
      ["Set-Cookie", endedSessionCookie(appUrl)],
      ["Set-Cookie", setCookie(cookie, value, NOTICE_SECONDS, appUrl)],
      // Only the cache: cookies and storage hold the notice and the theme (ASVS V14.3.1).
      ["Clear-Site-Data", '"cache"'],
    ]);
  },
});
