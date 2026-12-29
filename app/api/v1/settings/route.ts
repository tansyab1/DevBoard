import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { requireOwner } from "@/features/auth/application/require-owner";
import { webOwnerCheck } from "@/features/auth/infrastructure/owner-check";
import { changeInterval, readSettings } from "@/features/settings/application/settings";
import { getConfig } from "@/platform/config";
import { getWebDatabase } from "@/platform/db";
import { readInstanceState } from "@/platform/db/instance-lock";
import { ProblemError } from "@/platform/http/problem";
import { success } from "@/platform/http/respond";

const webhooks = () => ({ isConfigured: getConfig("web").githubWebhookSecret !== undefined });

export const GET = defineRoute({
  route: "/api/v1/settings",
  handler: async () => {
    const { data, serverTime } = await readSettings(getWebDatabase(), webhooks());
    return success(data, { serverTime });
  },
});

/** Changes the sync interval, the only setting that the contract lets change (R-045). */
export const PATCH = defineRoute({
  route: "/api/v1/settings",
  body: z.strictObject({ syncIntervalMinutes: z.literal([5, 10, 15]) }),
  handler: async ({ body, headers }) => {
    const db = getWebDatabase();
    const { dataGeneration: generation } = await readInstanceState(db);
    // Again, because the sender decides how long the body takes after the check of the kit. A deletion of
    // all data in between ended the session, and a later one changes the generation.
    await requireOwner(headers.get("cookie"), webOwnerCheck());
    const change = { ...webhooks(), generation, minutes: body.syncIntervalMinutes };
    const changed = await changeInterval(db, change);
    // The deletion has ended every session too.
    if (changed.outcome === "refused") throw new ProblemError("unauthenticated");
    const { data, serverTime } = changed.value;
    return success(data, { serverTime });
  },
});
