import "server-only";
import { eq } from "drizzle-orm";
import { getWebDatabase } from "@/platform/db";
import { apps } from "@/platform/db/schema";
import { logger } from "@/platform/logging";
import type { HiddenFacts } from "./use-hidden-apps";

/**
 * When each hidden app was hidden, and the ID that stays of it after a purge. The contract of the API has
 * neither. Never fails: without it, the rows have no date.
 */
export async function readHiddenFacts(): Promise<HiddenFacts> {
  try {
    const rows = await getWebDatabase()
      .select({ id: apps.id, hiddenAt: apps.hiddenAt, repositoryId: apps.githubRepoId })
      .from(apps)
      .where(eq(apps.visibility, "hidden"));
    return Object.fromEntries(
      rows.flatMap(({ id, hiddenAt, repositoryId }) =>
        hiddenAt
          ? [[id, { hiddenAt: hiddenAt.toISOString(), repositoryId: String(repositoryId) }]]
          : [],
      ),
    );
  } catch (error) {
    logger.error("the dates of the hidden apps could not be read", {}, error);
    return {};
  }
}
