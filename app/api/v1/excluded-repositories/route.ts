import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { listExcluded } from "@/features/onboarding/application/readmit";
import { getWebDatabase } from "@/platform/db";
import { success } from "@/platform/http/respond";
import { integerText } from "@/platform/http/validate";

/** The last ID of the page before. Encoded, because the contract calls it opaque. */
const cursorOf = (id: number) => Buffer.from(String(id)).toString("base64url");
const cursorText = z
  .string()
  .max(512)
  .transform((text) => Buffer.from(text, "base64url").toString("utf8"))
  .pipe(z.string().regex(/^\d{1,16}$/))
  .transform(Number)
  .pipe(z.int());

/** The purged repositories, only by their IDs (R-008). */
export const GET = defineRoute({
  route: "/api/v1/excluded-repositories",
  query: z.strictObject({
    limit: integerText({ min: 1, max: 100 }).default(50),
    cursor: cursorText.default(0),
  }),
  handler: async ({ query: { limit, cursor } }) => {
    const page = await listExcluded(getWebDatabase(), { after: cursor, limit });
    const { data, serverTime, total, last } = page;
    const nextCursor = last === null ? null : cursorOf(last);
    return success(data, { serverTime, total, nextCursor });
  },
});
