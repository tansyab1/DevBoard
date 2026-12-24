import { readOwnerProfile } from "@/features/auth/infrastructure/owner-profile";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { OwnerMenu as Menu } from "@/features/auth/ui/owner-menu";
import { getWebDatabase } from "@/platform/db";

/** Top bar from 768 px: the avatar and the menu of the account. */
export async function OwnerMenu() {
  // The layout has checked already, and the check of one request runs once. This one keeps the profile safe
  // wherever the slot is used.
  await requireOwnerPage();
  const owner = await readOwnerProfile(getWebDatabase());
  return owner ? <Menu {...owner} /> : null;
}
