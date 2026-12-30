import type { Metadata } from "next";
import { PanelSkeleton } from "@/features/app-detail/ui/tabs";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { Trends } from "../../_slots/trends";
import { SlotPart, type TabPageProps, t, titleOf } from "../tab-page";

export async function generateMetadata(props: TabPageProps): Promise<Metadata> {
  await requireOwnerPage();
  return titleOf("trends", props);
}

export default async function TrendsTab({ params }: TabPageProps) {
  await requireOwnerPage();
  return (
    <SlotPart
      params={params}
      slot={Trends}
      // T-091 gives each chart a failure of its own. This one stands for all of them.
      failure={t("trends.loadFailed", { series: t("trends.heading") })}
      fallback={<PanelSkeleton tab="trends" />}
    />
  );
}
