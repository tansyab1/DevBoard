import type { Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { AppShell } from "@/components/devboard/app-shell";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { ClientMessages } from "@/i18n/client-messages";
import { isSidebarOpen, sidebarCookieName } from "@/lib/sidebar-state";
import { getConfig } from "@/platform/config";
import { CommandPalette } from "./_slots/command-palette";
import { Freshness } from "./_slots/freshness";
import { InboxBadge } from "./_slots/inbox-badge";
import { OwnerMenu } from "./_slots/owner-menu";
import { RefreshAction } from "./_slots/refresh-action";
import { RefreshAll } from "./_slots/refresh-all";
import { Shortcuts } from "./_slots/shortcuts";
import { StaleBanner } from "./_slots/stale-banner";
import { SyncCenter } from "./_slots/sync-center";
import { ThemeToggle } from "./_slots/theme-toggle";
import { OwnerProviders } from "./providers";
import { readServerTime } from "./server-time";
import "../shell.css";

/** Up to the edges of a phone. `app/shell.css` keeps the bars out of the safe areas. */
export const viewport: Viewport = { viewportFit: "cover" };

const SLOTS = {
  commandPalette: <CommandPalette />,
  freshness: <Freshness />,
  refreshAll: <RefreshAll />,
  themeToggle: <ThemeToggle />,
  ownerMenu: <OwnerMenu />,
  inboxBadge: <InboxBadge />,
  staleBanner: <StaleBanner />,
  overlays: (
    <>
      <SyncCenter />
      <RefreshAction />
      <Shortcuts />
    </>
  ),
};

/** The frame of every owner page. Next.js keeps it while the pages change, so each page checks too. */
export default async function OwnerLayout({ children }: { children: ReactNode }) {
  await requireOwnerPage();
  const [serverTime, isOpen] = await Promise.all([readServerTime(), readSidebarState()]);

  return (
    <ClientMessages namespaces={["app", "common", "shell", "sync", "time"]}>
      <OwnerProviders serverTime={serverTime.toISOString()}>
        <AppShell defaultSidebarOpen={isOpen} slots={SLOTS}>
          {children}
        </AppShell>
      </OwnerProviders>
    </ClientMessages>
  );
}

async function readSidebarState(): Promise<boolean> {
  const isSecure = getConfig("web").appUrl.startsWith("https:");
  return isSidebarOpen((await cookies()).get(sidebarCookieName(isSecure))?.value);
}
