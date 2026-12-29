import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";

/**
 * The first tab of S3. It shows nothing, so that the header has a page.
 * @stub T-079
 */
export default async function AppOverviewPage() {
  await requireOwnerPage();
  return null;
}
