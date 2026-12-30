import type { Metadata } from "next";
import { PanelSkeleton, SectionSkeleton } from "@/features/app-detail/ui/tabs";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { CATALOGUE } from "@/i18n/catalogue";
import { Community } from "../../_slots/community";
import { ResponseTime } from "../../_slots/response-time";
import { SlotPart, type TabPageProps, titleOf } from "../tab-page";

export async function generateMetadata(props: TabPageProps): Promise<Metadata> {
  await requireOwnerPage();
  return titleOf("community", props);
}

export default async function CommunityTab({ params }: TabPageProps) {
  await requireOwnerPage();
  return (
    <div className="flex flex-col gap-6">
      <SlotPart
        params={params}
        slot={Community}
        failure={CATALOGUE.appDetail.community.loadFailed}
        fallback={<PanelSkeleton tab="community" />}
      />
      <SlotPart
        params={params}
        slot={ResponseTime}
        failure={CATALOGUE.responseTime.loadFailed}
        fallback={<SectionSkeleton isList />}
      />
    </div>
  );
}
