import "server-only";
import { allowedAvatar } from "@/lib/github-addresses";
import type { Database } from "@/platform/db";
import { ownerProfile } from "@/platform/db/schema";
import type { OwnerAccount } from "../domain/session";

export type OwnerProfile = Pick<OwnerAccount, "login" | "displayName" | "avatarUrl">;

/** Who the owner is, as of the last sign-in. `undefined` once all data is deleted. */
export async function readOwnerProfile(db: Database): Promise<OwnerProfile | undefined> {
  const { login, displayName, avatarUrl } = ownerProfile;
  // The table has one row at most.
  const [owner] = await db.select({ login, displayName, avatarUrl }).from(ownerProfile);
  return owner && { ...owner, avatarUrl: owner.avatarUrl && allowedAvatar(owner.avatarUrl) };
}
