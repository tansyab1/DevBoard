import { after } from "next/server";
import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { requireOwner } from "@/features/auth/application/require-owner";
import { isSessionActive } from "@/features/auth/infrastructure/sessions";
import { cleanUpPeople, purgeApp } from "@/features/portfolio/application/purge";
import { getConfig } from "@/platform/config";
import { getWebDatabase } from "@/platform/db";
import { noContent } from "@/platform/http/respond";

/** Deletes a hidden app for good (R-008). A repeat gives 404, which the UI counts as a success (R-009). */
export const POST = defineRoute({
  route: "/api/v1/apps/{appId}/purge",
  params: z.strictObject({ appId: z.string().min(1).max(64) }),
  handler: async ({ params: { appId }, headers, requestId, log }) => {
    const db = getWebDatabase();
    const { appUrl, ownerGithubId } = getConfig("web");
    await purgeApp(
      { appId, requestId },
      {
        db,
        checkOwner: (tx) =>
          requireOwner(headers.get("cookie"), {
            appUrl,
            isSessionActive: (token) => isSessionActive(tx, token, ownerGithubId),
          }),
      },
    );
    // A step of its own, once the answer has been sent, so that it cannot change the answer.
    after(() => cleanUpPeople(db, log));
    return noContent();
  },
});
