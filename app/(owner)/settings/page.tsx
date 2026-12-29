import { redirect } from "next/navigation";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";

/** The navigation of the app leads here, and S5 starts with its first page. */
export default async function SettingsPage() {
  await requireOwnerPage();
  redirect("/settings/sync");
}
