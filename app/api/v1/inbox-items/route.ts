import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { inboxCursor, listInbox } from "@/features/inbox/application/list";
import { readInbox } from "@/features/inbox/infrastructure/list";
import { getWebDatabase } from "@/platform/db";
import { success } from "@/platform/http/respond";
import { integerText } from "@/platform/http/validate";

const MOST_ITEMS = 100;
const LONGEST_ID = 64;
const booleanText = z.enum(["true", "false"]).transform((text) => text === "true");

/** What waits for the owner, longest first (R-027, R-028). */
export const GET = defineRoute({
  route: "/api/v1/inbox-items",
  query: z.strictObject({
    app: z.string().max(LONGEST_ID).optional(),
    type: z.enum(["issue", "pull_request"]).optional(),
    first: booleanText.default(false),
    dismissed: booleanText.default(false),
    limit: integerText({ min: 1, max: MOST_ITEMS }).default(50),
    cursor: inboxCursor.optional(),
  }),
  handler: async ({ query }) => {
    const { items, meta } = await listInbox(query, (page) => readInbox(getWebDatabase(), page));
    return success(items, meta);
  },
});
