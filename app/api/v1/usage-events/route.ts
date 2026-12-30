import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { requireOwner } from "@/features/auth/application/require-owner";
import { webOwnerCheck } from "@/features/auth/infrastructure/owner-check";
import { USAGE_EVENT_FIELDS, usageEventRow } from "@/features/usage/domain/events";
import { storeUsageEvent } from "@/features/usage/infrastructure/events";
import { getWebDatabase } from "@/platform/db";
import { readInstanceState } from "@/platform/db/instance-lock";
import { noContent } from "@/platform/http/respond";

const { overview_viewed, inbox_item_opened } = USAGE_EVENT_FIELDS;

/**
 * Stores the two events that only the browser knows. The other seven come from the server, so nobody can
 * send them here. An event of a deleted app, or one that a deletion overtakes, is dropped and gets the same
 * answer: the browser can do nothing about it. A failure of the database is a 500, unlike in the port.
 */
export const POST = defineRoute({
  route: "/api/v1/usage-events",
  body: z.discriminatedUnion("event", [
    z.strictObject({ event: z.literal("overview_viewed"), fields: overview_viewed }),
    z.strictObject({ event: z.literal("inbox_item_opened"), fields: inbox_item_opened }),
  ]),
  handler: async ({ body, headers }) => {
    const db = getWebDatabase();
    const { dataGeneration: generation } = await readInstanceState(db);
    // The kit checked the session before it read the body, and the sender decides how long that takes. A
    // deletion of all data in between ended the session. A later one changes the generation, so the
    // event is dropped.
    await requireOwner(headers.get("cookie"), webOwnerCheck());
    await storeUsageEvent(db, { generation, row: usageEventRow(body.event, body.fields) });
    return noContent();
  },
});
