import "server-only";
import type { Database } from "@/platform/db";
import { logger } from "@/platform/logging";
import { parseUsageEvent, usageEventNameOf, type UsageEvent } from "../../domain/events";
import { storeUsageEvent } from "../../infrastructure/events";

export type { UsageEvent };

interface RecordedEvent {
  /** `dataGeneration` of the state that the work started with (`platform/db/instance-lock.ts`). */
  readonly generation: number;
  readonly event: UsageEvent;
}

/**
 * Stores one event in a transaction of its own (plan.md §4.2). Never throws, so neither a refused event
 * nor a failure of the database breaks the action. `true` only if the event was stored; `false` also if
 * all data or the app was deleted meanwhile.
 *
 * Call it after the transaction of the action has ended, never inside: it takes a second connection, and
 * an event of an action that is undone would stay.
 */
export async function recordUsageEvent(
  db: Database,
  { generation, event }: RecordedEvent,
): Promise<boolean> {
  const row = parseUsageEvent(event);
  if (!row) {
    logger.warn("A usage event was refused.", { event: usageEventNameOf(event) });
    return false;
  }
  try {
    return await storeUsageEvent(db, { generation, row });
  } catch (error) {
    logger.warn("A usage event was not stored.", { event: row.event }, error);
    return false;
  }
}
