import type { Metadata } from "next";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { CATALOGUE } from "@/i18n/catalogue";

export async function generateMetadata(): Promise<Metadata> {
  await requireOwnerPage();
  return { title: `${CATALOGUE.settings.apps.heading} · ${CATALOGUE.settings.heading}` };
}

/**
 * S5, Apps: the visible and the hidden apps.
 * @stub T-105
 */
export default async function AppsPage() {
  await requireOwnerPage();

  return <h2>{CATALOGUE.settings.apps.heading}</h2>;
}
