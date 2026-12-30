import type { Metadata } from "next";
import { listParts } from "@/app/api/v1/apps/parts";
import { syncRuns } from "@/app/api/v1/sync-runs/start-run";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { listApps } from "@/features/portfolio/application/list";
import {
  type AppList,
  type Refresh,
  refreshOf,
} from "@/features/portfolio/ui/overview-table/app-list";
import { Overview } from "@/features/portfolio/ui/overview-table/overview";
import { CATALOGUE } from "@/i18n/catalogue";
import { ClientMessages } from "@/i18n/client-messages";
import { getWebDatabase } from "@/platform/db";
import { logger } from "@/platform/logging";

export async function generateMetadata(): Promise<Metadata> {
  await requireOwnerPage();
  return { title: CATALOGUE.overview.heading };
}

/** S2: every visible app, and where to act. */
export default async function OverviewPage() {
  await requireOwnerPage();

  return (
    <ClientMessages
      namespaces={["appActions", "attention", "common", "overview", "status", "sync", "time"]}
    >
      <Overview initial={readAppList()} />
    </ClientMessages>
  );
}

/** Never fails: without a list the browser asks the API, and shows its failure with "Retry". */
async function readAppList(): Promise<AppList | null> {
  try {
    const [{ apps, meta }, refresh] = await Promise.all([
      // One page for all, so that no app can move to another one.
      listApps(
        { visibility: "visible", limit: Number.MAX_SAFE_INTEGER, cursor: undefined },
        listParts,
      ),
      readRefresh(),
    ]);
    return { apps, refresh, serverTime: meta.serverTime.toISOString() };
  } catch (error) {
    logger.error("the overview could not be read", {}, error);
    return null;
  }
}

async function readRefresh(): Promise<Refresh | null> {
  const db = getWebDatabase();
  const active = await syncRuns.readActive(db);
  const found = active && (await syncRuns.read(db, active.id));
  return found && refreshOf(found.run);
}
