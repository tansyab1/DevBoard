import type { Metadata } from "next";
import { PanelSkeleton } from "@/features/app-detail/ui/tabs";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { CATALOGUE } from "@/i18n/catalogue";
import { Releases } from "../../_slots/releases";
import { SlotPart, type TabPageProps, titleOf } from "../tab-page";

export async function generateMetadata(props: TabPageProps): Promise<Metadata> {
  await requireOwnerPage();
  return titleOf("releases", props);
}

export default async function ReleasesTab({ params }: TabPageProps) {
  await requireOwnerPage();
  return (
    <SlotPart
      params={params}
      slot={Releases}
      failure={CATALOGUE.appDetail.releases.loadFailed}
      fallback={<PanelSkeleton tab="releases" />}
    />
  );
}
