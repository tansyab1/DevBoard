import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { syncRuns } from "@/app/api/v1/sync-runs/start-run";
import { requireOwner } from "@/features/auth/application/require-owner";
import { webOwnerCheck } from "@/features/auth/infrastructure/owner-check";
import { createStartImport } from "@/features/onboarding/application/import";
import { nextSlot, slotOfApp } from "@/features/sync/domain/slots";
import { getWebDatabase } from "@/platform/db";
import { readInstanceState, writeWithLock } from "@/platform/db/instance-lock";
import { ProblemError } from "@/platform/http/problem";
import { success } from "@/platform/http/respond";
import { webJobs } from "@/platform/jobs";

const PROBLEMS = {
  not_connected: "not_connected",
  nothing_to_import: "no_visible_apps",
  // The deletion has ended every session too.
  refused: "unauthenticated",
} as const;

/** "Start import" (R-005). A repeated start gives the running import, so it needs no key. */
export const POST = defineRoute({
  route: "/api/v1/imports",
  body: z.strictObject({ includeForks: z.boolean(), includeArchived: z.boolean() }),
  handler: async ({ body, headers }) => {
    const database = getWebDatabase();
    const { dataGeneration: generation } = await readInstanceState(database);
    // Again, because the sender decides how long the body takes after the check of the kit. A deletion of
    // all data in between ended the session, and a later one changes the generation.
    await requireOwner(headers.get("cookie"), webOwnerCheck());
    const startImport = createStartImport({
      ...{ database, write: writeWithLock, jobs: await webJobs(database), nextSlot, slotOfApp },
      readRun: async (tx, runId) => {
        const found = await syncRuns.read(tx, runId);
        if (!found) throw new Error("The run of an import is gone.");
        return found;
      },
    });
    const outcome = await startImport(generation, body);
    if (!("run" in outcome)) throw new ProblemError(PROBLEMS[outcome.kind]);
    const { run, serverTime } = outcome.run;
    const location = `/api/v1/sync-runs/${run.id}`;
    return success(run, { serverTime }, { status: 202, headers: { Location: location } });
  },
});
