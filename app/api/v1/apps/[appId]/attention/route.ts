import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { explainAttention } from "@/features/portfolio/application/list";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import { syncErrorState } from "@/features/sync/domain/error-state";
import { getWebDatabase } from "@/platform/db";
import { ProblemError } from "@/platform/http/problem";
import { success } from "@/platform/http/respond";

/** The score breakdown (R-014), from the same facts and by the same function as the list. */
export const GET = defineRoute({
  route: "/api/v1/apps/{appId}/attention",
  params: z.strictObject({ appId: z.string().min(1).max(64) }),
  handler: async ({ params: { appId } }) => {
    const explained = await explainAttention(appId, {
      readOverview: (visibility) => readOverview(getWebDatabase(), visibility),
      syncErrorState,
    });
    if (!explained) throw new ProblemError("not_found");
    return success(explained.breakdown, { serverTime: explained.serverTime });
  },
});
