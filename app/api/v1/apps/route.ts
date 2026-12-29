import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { cursorText, listApps } from "@/features/portfolio/application/list";
import { success } from "@/platform/http/respond";
import { integerText } from "@/platform/http/validate";
import { listParts } from "./parts";

/** Architecture §7: the usual 200 apps fit in one page. */
const MOST_APPS = 200;

/** The overview (R-010). The browser sorts, filters and searches what it has loaded. */
export const GET = defineRoute({
  route: "/api/v1/apps",
  query: z.strictObject({
    visibility: z.enum(["visible", "hidden"]).default("visible"),
    limit: integerText({ min: 1, max: MOST_APPS }).default(MOST_APPS),
    cursor: cursorText.optional(),
  }),
  handler: async ({ query }) => {
    const { apps, meta } = await listApps(query, listParts);
    return success(apps, meta);
  },
});
