import { notFound } from "next/navigation";
import { readCommunity } from "@/features/app-detail/infrastructure/activity";
import { CommunitySections } from "@/features/app-detail/ui/community";
import { isContributorCountIncomplete } from "@/features/trends/domain/contributor-count";
import { getWebDatabase } from "@/platform/db";
import type { TabSlot } from "./slot";

/** The tab with issues, pull requests and contributors. */
export const Community: TabSlot = async ({ app }) => {
  const community = await readCommunity(getWebDatabase(), app.id);
  // Hidden or purged since the page has found it.
  if (!community) notFound();
  return (
    <CommunitySections
      community={community}
      hasMoreContributors={isContributorCountIncomplete(community.contributors)}
    />
  );
};
