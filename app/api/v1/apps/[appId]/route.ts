import { createTranslator } from "next-intl";
import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { requireOwner } from "@/features/auth/application/require-owner";
import { webOwnerCheck } from "@/features/auth/infrastructure/owner-check";
import { listApps, type ListAppsParts } from "@/features/portfolio/application/list";
import { changeVisibility } from "@/features/portfolio/application/visibility";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import { syncErrorState } from "@/features/sync/domain/error-state";
import { CATALOGUE } from "@/i18n/catalogue";
import { LOCALE } from "@/i18n/config";
import { ageText } from "@/lib/datetime/age";
import { getWebDatabase } from "@/platform/db";
import { readInstanceState } from "@/platform/db/instance-lock";
import { ProblemError } from "@/platform/http/problem";
import { success } from "@/platform/http/respond";
import { webJobs } from "@/platform/jobs";

const texts = { locale: LOCALE, messages: CATALOGUE } as const;
const linkText = createTranslator({ ...texts, namespace: "appActions.link" });
const reasonText = createTranslator({ ...texts, namespace: "attention.reason" });
const timeText = createTranslator({ ...texts, namespace: "time" });

/** The same as in `apps/route.ts`. To be replaced by `listParts` of `apps/parts.ts`, which comes with T-073. */
const listParts: ListAppsParts = {
  readOverview: (visibility) => readOverview(getWebDatabase(), visibility),
  syncErrorState,
  describeWait: ({ kind, number, since }, now) =>
    reasonText(kind, {
      number: String(number),
      duration: ageText(timeText, "long", since, now.getTime()),
    }),
  linkLabels: { github: linkText("github"), homepage: linkText("homepage") },
};

/** Hides or unhides an app (R-007), and answers with the app as the list shows it. */
export const PATCH = defineRoute({
  route: "/api/v1/apps/{appId}",
  params: z.strictObject({ appId: z.string().min(1).max(64) }),
  body: z.strictObject({ visibility: z.enum(["visible", "hidden"]) }),
  handler: async ({ params: { appId }, body: { visibility }, headers }) => {
    const db = getWebDatabase();
    const { dataGeneration: generation } = await readInstanceState(db);
    // A hide queues nothing, so it also works while pg-boss does not start.
    const change =
      visibility === "visible" ? { visibility, jobs: await webJobs(db) } : { visibility };
    // Again, because the sender decides how long the body takes after the check of the kit. A deletion of all
    // data in between ended the session, and a later one changes the generation.
    await requireOwner(headers.get("cookie"), webOwnerCheck());

    const changed = await changeVisibility(db, { appId, generation, ...change });
    // The deletion has ended every session too.
    if (changed.outcome === "refused") throw new ProblemError("unauthenticated");
    if (!changed.value) throw new ProblemError("not_found");

    // Not in the transaction, so that no sync waits for it. Another request can have changed the app again.
    for (const shown of visibility === "hidden" ? HIDDEN_FIRST : VISIBLE_FIRST) {
      const { apps, meta } = await listApps({ visibility: shown, limit: Infinity }, listParts);
      const app = apps.find(({ id }) => id === appId);
      if (app) return success(app, { serverTime: meta.serverTime });
    }
    throw new ProblemError("not_found");
  },
});

const HIDDEN_FIRST = ["hidden", "visible"] as const;
const VISIBLE_FIRST = ["visible", "hidden"] as const;
