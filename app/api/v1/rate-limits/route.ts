import { defineRoute } from "@/app/api/_route/define-route";
import { readRateLimits } from "@/features/settings/application/settings";
import { getWebDatabase } from "@/platform/db";
import { success } from "@/platform/http/respond";

/** The use of GitHub's limits, for the meter of the settings (R-037, R-045). */
export const GET = defineRoute({
  route: "/api/v1/rate-limits",
  handler: async () => {
    const { data, serverTime } = await readRateLimits(getWebDatabase());
    return success(data, { serverTime });
  },
});
