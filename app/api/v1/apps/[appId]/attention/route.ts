import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { deriveAttention } from "@/features/portfolio/domain/attention";
import { deriveStatus } from "@/features/portfolio/domain/status";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import { readAppSettings } from "@/features/repo-content/application";
import { syncErrorState } from "@/features/sync/domain/error-state";
import { getWebDatabase } from "@/platform/db";
import { ProblemError } from "@/platform/http/problem";
import { success } from "@/platform/http/respond";

/** The score breakdown (R-014), from the same facts and by the same function as the list. */
export const GET = defineRoute({
  route: "/api/v1/apps/{appId}/attention",
  params: z.strictObject({ appId: z.string().min(1).max(64) }),
  handler: async ({ params: { appId } }) => {
    const overview = await readOverview(getWebDatabase(), "visible");
    const app = overview.apps.find(({ id }) => id === appId);
    if (!app) throw new ProblemError("not_found");

    const { serverTime: now, longPartialOutage } = overview;
    const settings = (await readAppSettings([appId])).get(appId);
    const latestPublishedAt = app.latestRelease?.publishedAt ?? null;
    const { score, isArchived, lines } = deriveAttention(
      {
        status: settings?.status ?? deriveStatus({ ...app, latestPublishedAt }, now),
        items: app.unansweredItems,
        hasSyncError:
          syncErrorState(app, longPartialOutage ? [longPartialOutage] : [], now) !== null,
        latestPublishedAt,
        lastCommitAt: app.lastCommitAt,
      },
      now,
    );
    return success({ score, isArchived, lines }, { serverTime: now });
  },
});
