import { defineRoute } from "@/app/api/_route/define-route";
import { endedSessionCookie, readSessionToken } from "@/features/auth/domain/session";
import { endSession } from "@/features/auth/infrastructure/sessions";
import { getConfig } from "@/platform/config";
import { getWebDatabase } from "@/platform/db";
import { ProblemError } from "@/platform/http/problem";
import { noContent } from "@/platform/http/respond";
import { recordSecurityEvent } from "@/platform/logging/security-events";

/**
 * Signs this browser out (R-038). The cookie goes only once the row is gone, so a browser never looks signed
 * out while its session still works.
 */
export const DELETE = defineRoute({
  route: "/api/v1/session",
  handler: async ({ headers, requestId }) => {
    const { appUrl } = getConfig("web");
    const token = readSessionToken(headers.get("cookie"), appUrl);
    // The owner check of the kit has read the same cookie, so there is one.
    if (token === undefined) throw new ProblemError("unauthenticated");

    const event = { action: "sign_out", scope: "current", requestId } as const;
    let hasEnded: boolean;
    try {
      hasEnded = await endSession(getWebDatabase(), token);
    } catch (error) {
      recordSecurityEvent({ ...event, result: "failed" });
      throw error;
    }
    // Of two requests at the same moment only one ends the session, which is one sign-out (NR-023).
    if (hasEnded) recordSecurityEvent({ ...event, result: "success" });
    return noContent({
      "Set-Cookie": endedSessionCookie(appUrl),
      // Only the cache: cookies and storage hold choices that stay, such as the theme (ASVS V14.3.1).
      "Clear-Site-Data": '"cache"',
    });
  },
});
