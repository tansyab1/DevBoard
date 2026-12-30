import type { Metadata } from "next";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { CATALOGUE } from "@/i18n/catalogue";
import { ClientMessages } from "@/i18n/client-messages";
import { Apps } from "./apps";
import { readHiddenFacts } from "./read-hidden-facts";

export async function generateMetadata(): Promise<Metadata> {
  await requireOwnerPage();
  return { title: `${CATALOGUE.settings.apps.heading} · ${CATALOGUE.settings.heading}` };
}

/** S5, Apps: the visible and the hidden apps. */
export default async function AppsPage() {
  await requireOwnerPage();

  return (
    <ClientMessages namespaces={["appActions", "common", "problem", "settings", "status"]}>
      <Apps facts={await readHiddenFacts()} />
    </ClientMessages>
  );
}
