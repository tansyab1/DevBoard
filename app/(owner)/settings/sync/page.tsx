import type { Metadata } from "next";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { SyncSettings } from "@/features/settings/ui/sync/sync-settings";
import { CATALOGUE } from "@/i18n/catalogue";

export async function generateMetadata(): Promise<Metadata> {
  await requireOwnerPage();
  return { title: `${CATALOGUE.settings.sync.heading} · ${CATALOGUE.settings.heading}` };
}

/** S5, Sync: the interval, the budget and the webhooks. */
export default async function SyncPage() {
  await requireOwnerPage();

  return <SyncSettings />;
}
