import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { getWebDatabase } from "@/platform/db";
import { success } from "@/platform/http/respond";
import { integerText } from "@/platform/http/validate";
import { syncRuns } from "../sync-runs/start-run";
import { readSyncStatus } from "./read-status";

/** Architecture §7: the usual 200 apps fit in one page. */
const MOST_APPS = 200;

/** How old the data is (R-036), and the run that the owner started (R-034). Every page asks each minute. */
export const GET = defineRoute({
  route: "/api/v1/sync-status",
  query: z.strictObject({
    limit: integerText({ min: 1, max: MOST_APPS }).default(MOST_APPS),
    cursor: z.uuid().optional(),
  }),
  handler: async ({ query }) => {
    const { status, meta } = await readSyncStatus(getWebDatabase(), query, syncRuns.readActive);
    return success(status, meta);
  },
});
