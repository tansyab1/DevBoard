import { defineRoute } from "@/app/api/_route/define-route";
import { attemptCookie } from "@/features/auth/domain/attempt";
import { beginSignIn } from "@/features/auth/infrastructure/github-oauth";
import { getConfig } from "@/platform/config";
import { noPageOpened, signInFailed, toGithub } from "../answers";

/** Begins a sign-in: ties `state` and the PKCE verifier to this browser and goes to GitHub (ADR-0003). */
export const GET = defineRoute({
  route: "/auth/github/start",
  access: "public",
  // Only our own pages link to it.
  navigation: { from: "own-site", refusal: noPageOpened },
  handler: async () => {
    const config = getConfig("web");
    const { attempt, address } = await beginSignIn(config);
    return toGithub(address, attemptCookie(attempt, config.appUrl));
  },
  failureResponse: () => signInFailed(getConfig("web").appUrl),
});
