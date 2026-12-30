import { defineRoute } from "@/app/api/_route/define-route";
import { getWebDatabase } from "@/platform/db";
import { success } from "@/platform/http/respond";
import { readConnection } from "./connection";

/** The state of the installation (R-003). */
export const GET = defineRoute({
  route: "/api/v1/github-connection",
  handler: async () => {
    const { data, serverTime } = await readConnection(getWebDatabase());
    return success(data, { serverTime });
  },
});
