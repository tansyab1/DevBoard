import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { syncRuns } from "@/app/api/v1/sync-runs/start-run";
import { requireOwner } from "@/features/auth/application/require-owner";
import { webOwnerCheck } from "@/features/auth/infrastructure/owner-check";
import { createReadmit } from "@/features/onboarding/application/readmit";
import { getWebDatabase } from "@/platform/db";
import { readInstanceState, writeWithLock } from "@/platform/db/instance-lock";
import { ProblemError } from "@/platform/http/problem";
import { success } from "@/platform/http/respond";
import { webJobs } from "@/platform/jobs";

const PROBLEMS = {
  not_found: "not_found",
  // The deletion has ended every session too.
  refused: "unauthenticated",
} as const;

/** "Unhide and re-import" (R-008). A repeat gives 404, because the repository is not on the list any more. */
export const DELETE = defineRoute({
  route: "/api/v1/excluded-repositories/{githubRepoId}",
  params: z.strictObject({ githubRepoId: z.string().regex(/^\d{1,20}$/) }),
  handler: async ({ params, headers }) => {
    const githubRepoId = Number(params.githubRepoId);
    // The contract allows more digits than an ID can have.
    if (!Number.isSafeInteger(githubRepoId)) throw new ProblemError("not_found");
    const database = getWebDatabase();
    const { dataGeneration: generation } = await readInstanceState(database);
    // Again, because a deletion of all data after the check of the kit ended the session, and a later one
    // changes the generation.
    await requireOwner(headers.get("cookie"), webOwnerCheck());
    const readmit = createReadmit({
      ...{ database, write: writeWithLock, jobs: await webJobs(database) },
      readRun: (tx, runId) => syncRuns.read(tx, runId),
    });
    const outcome = await readmit(generation, githubRepoId);
    if (outcome.kind !== "readmitted") throw new ProblemError(PROBLEMS[outcome.kind]);
    const { run, serverTime } = outcome.run;
    const location = `/api/v1/sync-runs/${run.id}`;
    return success(run, { serverTime }, { status: 202, headers: { Location: location } });
  },
});
