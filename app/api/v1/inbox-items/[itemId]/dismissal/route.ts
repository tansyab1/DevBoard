import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { requireOwner } from "@/features/auth/application/require-owner";
import { webOwnerCheck } from "@/features/auth/infrastructure/owner-check";
import { getWebDatabase } from "@/platform/db";
import { readInstanceState } from "@/platform/db/instance-lock";
import { ProblemError } from "@/platform/http/problem";
import { noContent } from "@/platform/http/respond";
import { dismiss, restore } from "./store-dismissal";

const params = z.strictObject({ itemId: z.string().min(1).max(64) });

/** Dismisses an item until it has new activity (R-029). Nothing is written to GitHub. */
export const PUT = defineRoute({
  route: "/api/v1/inbox-items/{itemId}/dismissal",
  params,
  handler: ({ params: { itemId }, headers }) => respond(dismiss, itemId, headers),
});

/** Restores a dismissed item. */
export const DELETE = defineRoute({
  route: "/api/v1/inbox-items/{itemId}/dismissal",
  params,
  handler: ({ params: { itemId }, headers }) => respond(restore, itemId, headers),
});

async function respond(
  change: typeof dismiss,
  itemId: string,
  headers: Headers,
): Promise<Response> {
  const db = getWebDatabase();
  const { dataGeneration: generation } = await readInstanceState(db);
  // Again, because a deletion of all data after the check of the kit ended the session, and a later one
  // changes the generation.
  await requireOwner(headers.get("cookie"), webOwnerCheck());
  const changed = await change(db, { itemId, generation });
  // The deletion has ended every session too.
  if (changed.outcome === "refused") throw new ProblemError("unauthenticated");
  if (!changed.value) throw new ProblemError("not_found");
  return noContent();
}
