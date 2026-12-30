import type { Metadata } from "next";
import { createTranslator } from "next-intl";
import { notFound, unstable_rethrow } from "next/navigation";
import { cache, type ReactNode } from "react";
import { findVisibleApp } from "@/features/app-detail/application/get-app";
import { type AppTab, Part, PartFailed } from "@/features/app-detail/ui/tabs";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { CATALOGUE } from "@/i18n/catalogue";
import { LOCALE } from "@/i18n/config";
import { getWebDatabase } from "@/platform/db";
import { logger } from "@/platform/logging";
import type { TabSlot } from "../_slots/slot";

export const t = createTranslator({
  locale: LOCALE,
  messages: CATALOGUE,
  namespace: "appDetail",
});

export interface TabPageProps {
  params: Promise<{ owner: string; repo: string }>;
}

/** One query for all parts of a page. */
const findApp = cache((owner: string, name: string) =>
  findVisibleApp({ owner, name }, getWebDatabase()),
);

/** The title of a tab, for example "trail-notes · Releases". Without an app it says nothing of it. */
export const titleOf =
  (tab: AppTab) =>
  async ({ params }: TabPageProps): Promise<Metadata> => {
    await requireOwnerPage();
    const { owner, repo } = await params;
    const app = await findApp(owner, repo).catch(() => null);
    return app ? { title: t("tabTitle", { app: app.name, tab: t(`tabs.${tab}`) }) } : {};
  };

interface SlotPartProps extends TabPageProps {
  slot: TabSlot;
  /** What stands in the place of the slot if it fails. */
  failure: string;
  fallback: ReactNode;
}

/** One slot of a tab, which loads and fails alone. */
export function SlotPart({ failure, fallback, ...props }: SlotPartProps) {
  return (
    <Part failure={failure} fallback={fallback}>
      <Filled {...props} failure={failure} />
    </Part>
  );
}

async function Filled({ params, slot, failure }: Omit<SlotPartProps, "fallback">) {
  try {
    const { owner, repo } = await params;
    const app = await findApp(owner, repo);
    // The same answer for an app that is hidden, purged or was never there.
    if (!app) notFound();
    return await slot({ app });
  } catch (error) {
    unstable_rethrow(error);
    logger.error("a part of an app could not be read", {}, error);
    return <PartFailed failure={failure} />;
  }
}
