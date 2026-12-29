import { defineRoute } from "@/app/api/_route/define-route";
import { success } from "@/platform/http/respond";
import { startCheck } from "../connection";

/** "Check again" (R-003). */
export const POST = defineRoute({
  route: "/api/v1/github-connection/checks",
  handler: async ({ headers }) => {
    const { data, serverTime } = await startCheck(headers);
    return success(data, { serverTime }, { status: 202 });
  },
});
