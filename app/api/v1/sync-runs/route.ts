import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { ProblemError } from "@/platform/http/problem";
import { startRun, syncRuns } from "./start-run";

/** "Refresh" and "Refresh all" (R-034). A repeated start gives the active run, so it needs no key. */
export const POST = defineRoute({
  route: "/api/v1/sync-runs",
  body: z.discriminatedUnion("scope", [
    z.strictObject({ scope: z.literal("all") }),
    z.strictObject({ scope: z.literal("app"), appId: z.string().min(1).max(64) }),
  ]),
  handler: async ({ body, headers }) => {
    const appId = body.scope === "app" ? body.appId : undefined;
    const answer = await startRun(headers, (tx) => syncRuns.refresh(tx, appId));
    if (!answer) throw new ProblemError(appId === undefined ? "no_visible_apps" : "not_found");
    return answer;
  },
});
