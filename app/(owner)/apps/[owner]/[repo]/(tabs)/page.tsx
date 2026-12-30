import type { Metadata } from "next";
import { OverviewGrid, SectionSkeleton } from "@/features/app-detail/ui/tabs";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { CATALOGUE } from "@/i18n/catalogue";
import { Journeys } from "../_slots/journeys";
import { Packages } from "../_slots/packages";
import { Roadmap } from "../_slots/roadmap";
import { Stage } from "../_slots/stage";
import { SlotPart, type TabPageProps, titleOf } from "./tab-page";

const { roadmap, journeys, workflow, packages } = CATALOGUE.appDetail;
const text = <SectionSkeleton rows={6} />;
const card = <SectionSkeleton isList />;

export async function generateMetadata(props: TabPageProps): Promise<Metadata> {
  await requireOwnerPage();
  return titleOf("overview", props);
}

/** The first tab of S3. */
export default async function OverviewTab({ params }: TabPageProps) {
  await requireOwnerPage();
  return (
    <OverviewGrid
      roadmap={
        <SlotPart params={params} slot={Roadmap} failure={roadmap.loadFailed} fallback={text} />
      }
      cards={
        <>
          <SlotPart params={params} slot={Stage} failure={workflow.loadFailed} fallback={card} />
          <SlotPart params={params} slot={Packages} failure={packages.loadFailed} fallback={card} />
        </>
      }
      journeys={
        <SlotPart params={params} slot={Journeys} failure={journeys.loadFailed} fallback={text} />
      }
    />
  );
}
