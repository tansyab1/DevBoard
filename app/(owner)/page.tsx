import type { Metadata } from "next";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { CATALOGUE } from "@/i18n/catalogue";

export async function generateMetadata(): Promise<Metadata> {
  await requireOwnerPage();
  return { title: CATALOGUE.overview.heading };
}

/** S2. T-073 adds the apps. */
export default async function OverviewPage() {
  await requireOwnerPage();

  return <h1>{CATALOGUE.overview.heading}</h1>;
}
