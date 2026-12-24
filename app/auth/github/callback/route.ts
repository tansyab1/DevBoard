import { defineRoute } from "@/app/api/_route/define-route";
import { finishSignIn } from "@/features/auth/application/sign-in";
import { identify } from "@/features/auth/infrastructure/github-oauth";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { getConfig } from "@/platform/config";
import { getWebDatabase } from "@/platform/db";
import { answerTo, noPageOpened, signInFailed } from "../answers";

/**
 * GitHub sends the browser back to here. The one GET that changes data: `state` protects it in place of
 * the CSRF check (ADR-0003). The contract has no 422 and no 500, so every failure goes to the sign-in page.
 */
export const GET = defineRoute({
  route: "/auth/github/callback",
  access: "public",
  // GitHub sends the browser, which is another site.
  navigation: { from: "anywhere", refusal: noPageOpened },
  rawQuery: true,
  handler: async ({ uncheckedQuery, headers, requestId, log }) => {
    const config = getConfig("web");
    const { appUrl, ownerGithubId } = config;
    const result = await finishSignIn(
      { query: uncheckedQuery, cookieHeader: headers.get("cookie"), requestId, log },
      {
        appUrl,
        ownerGithubId,
        db: getWebDatabase(),
        identify: (answer, answerLog) => identify(config, answer, answerLog),
        createSession,
      },
    );
    return answerTo(result, appUrl);
  },
  failureResponse: () => signInFailed(getConfig("web").appUrl),
});
