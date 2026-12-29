import { defineRoute, type UncheckedQuery } from "@/app/api/_route/define-route";
import { attemptCookie } from "@/features/auth/domain/attempt";
import { beginSignIn } from "@/features/auth/infrastructure/github-oauth";
import { getConfig } from "@/platform/config";
import { noPageOpened, signInFailed, toGithub } from "../answers";

/**
 * Whether the request comes from the button of the refusal page: `account=other`, exactly once. Everything
 * else starts the ordinary sign-in, because the contract has no 422. Nothing but this answer leaves the query.
 */
function choosesAccount(query: UncheckedQuery): boolean {
  const values = query.filter(([name]) => name === "account").map(([, value]) => value);
  return values.length === 1 && values[0] === "other";
}

/** Begins a sign-in: ties `state` and the PKCE verifier to this browser and goes to GitHub (ADR-0003). */
export const GET = defineRoute({
  route: "/auth/github/start",
  access: "public",
  // Only our own pages link to it.
  navigation: { from: "own-site", refusal: noPageOpened },
  rawQuery: true,
  handler: async ({ uncheckedQuery }) => {
    const config = getConfig("web");
    const { attempt, address } = await beginSignIn(config, {
      choosesAccount: choosesAccount(uncheckedQuery),
    });
    return toGithub(address, attemptCookie(attempt, config.appUrl));
  },
  failureResponse: () => signInFailed(getConfig("web").appUrl),
});
