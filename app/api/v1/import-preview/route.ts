import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { readImportPreview } from "@/features/onboarding/application/import";
import { getWebDatabase } from "@/platform/db";
import { ProblemError } from "@/platform/http/problem";
import { success } from "@/platform/http/respond";

/** `z.coerce.boolean()` would read "false" as true. */
const booleanText = z.enum(["true", "false"]).transform((text) => text === "true");

/** What an import with these choices would bring (R-004). */
export const GET = defineRoute({
  route: "/api/v1/import-preview",
  query: z.strictObject({
    includeForks: booleanText.default(false),
    includeArchived: booleanText.default(true),
  }),
  handler: async ({ query }) => {
    const preview = await readImportPreview(getWebDatabase(), query);
    if (!preview) throw new ProblemError("not_connected");
    return success(preview.data, { serverTime: preview.serverTime });
  },
});
