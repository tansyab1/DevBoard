import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { getWebDatabase } from "@/platform/db";
import { ProblemError } from "@/platform/http/problem";
import { success } from "@/platform/http/respond";
import { syncRuns } from "../start-run";

/** Progress and result of a run that the owner started (R-034). The page asks every 2 seconds. */
export const GET = defineRoute({
  route: "/api/v1/sync-runs/{runId}",
  params: z.strictObject({ runId: z.string().min(1).max(64) }),
  handler: async ({ params: { runId } }) => {
    const found = await syncRuns.read(getWebDatabase(), runId);
    if (!found) throw new ProblemError("not_found");
    return success(found.run, { serverTime: found.serverTime });
  },
});
