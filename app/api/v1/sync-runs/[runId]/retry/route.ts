import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { ProblemError } from "@/platform/http/problem";
import { startRun, syncRuns } from "../../start-run";

/**
 * "Retry failed" and "Resume import" (R-005, R-034). The contract has one answer for an unknown run and for
 * one that has nothing left to retry.
 */
export const POST = defineRoute({
  route: "/api/v1/sync-runs/{runId}/retry",
  params: z.strictObject({ runId: z.string().min(1).max(64) }),
  handler: async ({ params: { runId }, headers }) => {
    const answer = await startRun(headers, (tx) => syncRuns.retry(tx, runId));
    if (!answer) throw new ProblemError("not_found");
    return answer;
  },
});
