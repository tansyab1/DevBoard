import "server-only";
import type { Database } from "@/platform/db";
import { logger } from "@/platform/logging";
import { storeFreshnessCheck } from "../../infrastructure/freshness";

interface FreshnessCheck {
  readonly database: Database;
  /** `dataGeneration` of the state that the tick started with (`platform/db/instance-lock.ts`). */
  readonly generation: number;
  /** The time of the tick. */
  readonly now: Date;
}

/**
 * Makes the freshness check of one tick and stores it in its own transaction (R-043). Never throws, so a
 * failure of the database does not stop the rest of the tick. `true` only if the check was stored; `false`
 * also if all data was deleted meanwhile.
 */
export async function recordFreshnessCheck({
  database,
  generation,
  now,
}: FreshnessCheck): Promise<boolean> {
  try {
    return await storeFreshnessCheck(database, { generation, now });
  } catch (error) {
    logger.warn("A freshness check was not stored.", {}, error);
    return false;
  }
}
