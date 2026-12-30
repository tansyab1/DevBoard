import { notFound } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { RefreshAction } from "@/app/(owner)/_slots/refresh-action";
import { listParts } from "@/app/api/v1/apps/parts";
import { type FoundApp, getApp } from "@/features/app-detail/application/get-app";
import { AppHeader, AppHeaderSkeleton, AppLoadFailed } from "@/features/app-detail/ui/header";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { listApps } from "@/features/portfolio/application/list";
import { ClientMessages } from "@/i18n/client-messages";
import { getWebDatabase } from "@/platform/db";
import { logger } from "@/platform/logging";
import { AppActions } from "./_header-slots/app-actions";
import { ConfigWarning } from "./_header-slots/config-warning";
import { HiddenGuard } from "./hidden-guard";

interface Address {
  readonly owner: string;
  readonly repo: string;
}

/** S3: the header of one app above its tabs, which are the pages of this folder. */
export default async function AppLayout({
  params,
  children,
}: {
  params: Promise<Address>;
  children: ReactNode;
}) {
  await requireOwnerPage();
  const address = await params;

  return (
    <ClientMessages namespaces={["appActions", "appDetail", "common", "status", "sync", "time"]}>
      <HiddenGuard {...address}>
        <div className="group flex flex-col gap-6">
          <Suspense fallback={<AppHeaderSkeleton />}>
            <Header {...address} />
          </Suspense>
          {/* The failure of the header stands for the whole page. */}
          <div className="group-has-data-[slot=app-load-failed]:hidden">{children}</div>
        </div>
      </HiddenGuard>
    </ClientMessages>
  );
}

async function Header({ owner, repo }: Address) {
  const found = await readApp(owner, repo);
  if (!found) return <AppLoadFailed app={`${owner}/${repo}`} />;
  // T-108 tells the two apart. Until then neither says more than that there is no such page.
  if (found.state !== "visible") notFound();

  const { app, listed } = found;
  const { id, name } = app;
  // T-101 fills `RefreshAction`, also for "Retry" behind a failure (R-034).
  const refreshed = { id, name, owner: app.owner };
  return (
    <AppHeader
      app={app}
      refresh={<RefreshAction app={refreshed} />}
      actions={<AppActions app={listed} />}
      retry={<RefreshAction app={refreshed} isRetry />}
      warning={<ConfigWarning appId={id} />}
    />
  );
}

/** `null` if the app could not be read. */
async function readApp(owner: string, name: string): Promise<FoundApp | null> {
  try {
    return await getApp({ owner, name }, { db: getWebDatabase(), readListedApp });
  } catch (error) {
    logger.error("an app could not be read", {}, error);
    return null;
  }
}

/** The overview of one app, so that both pages have the same rules for status, links and freshness. */
async function readListedApp(id: string) {
  const { apps } = await listApps(
    { visibility: "visible", limit: 1 },
    {
      ...listParts,
      readOverview: async (visibility) => {
        const overview = await listParts.readOverview(visibility);
        return { ...overview, apps: overview.apps.filter((app) => app.id === id) };
      },
    },
  );
  return apps[0] ?? null;
}
