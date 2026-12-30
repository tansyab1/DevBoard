import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";

/** The first tab of S3. It shows nothing until T-079, so that the header has a page. */
export default async function AppOverviewPage() {
  await requireOwnerPage();
  return null;
}
