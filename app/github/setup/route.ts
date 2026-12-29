import { defineRoute } from "@/app/api/_route/define-route";
import { startCheck } from "@/app/api/v1/github-connection/connection";
import { noPageOpened } from "@/app/auth/github/answers";

/**
 * GitHub sends the browser back to here after an installation. Its parameters can be forged, so nobody reads
 * them: not `installation_id`, `setup_action` or `state` (ADR-0002, T14). Any site can send the owner here, but
 * that only starts a check that also runs by itself, and of which one at most waits.
 *
 * Open, question 18: this allows 300 requests a minute and "Check again" 10 (architecture §8), and by ADR-0003
 * no GET but the sign-in callback changes data.
 */
export const GET = defineRoute({
  route: "/github/setup",
  navigation: { from: "anywhere", refusal: noPageOpened },
  redirectsToSignIn: true,
  handler: async ({ headers }) => {
    await startCheck(headers);
    return new Response(null, {
      status: 303,
      headers: { Location: "/onboarding?step=connect" },
    });
  },
});
