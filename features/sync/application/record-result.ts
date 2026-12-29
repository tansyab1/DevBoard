import "server-only";
import { eq, sql } from "drizzle-orm";
import type { Database } from "@/platform/db";
import { writeWithLock, type LockedTransaction } from "@/platform/db/instance-lock";
import { apps, instanceState } from "@/platform/db/schema";
import type { SyncErrorCode } from "../domain/error-state";
import { nextAttempt, type SyncEnd } from "../domain/retry";
import { nextSlot } from "../domain/slots";

/** How a sync ended, with what is stored about it. */
export type FinishedSync =
  | {
      readonly kind: "succeeded";
      /** Whether it read all open items (ADR-0005). */
      readonly isFullPass: boolean;
    }
  | (Extract<SyncEnd, { kind: "failed" }> & { readonly code: SyncErrorCode })
  | Exclude<SyncEnd, { kind: "succeeded" | "failed" }>;

type Transaction = LockedTransaction<"key share">;
type LostApp = "app_gone" | "app_hidden" | "newer_sync";

export type RecordOutcome =
  | { readonly outcome: "stored" }
  /** The sync counts as no attempt, so the app stays due. */
  | { readonly outcome: "unchanged" }
  | {
      readonly outcome: "discarded";
      readonly reason: LostApp | "unconfigured" | "old_generation";
    };

/** What is needed here of the `SyncStart` in `infrastructure/store.ts`. */
interface Start {
  readonly appId: string;
  readonly startedAt: Date;
  /** Of the app when this sync began. */
  readonly lastAttemptAt: Date | null;
  readonly dataGeneration: number;
}

/** Is `lockApp()` of `infrastructure/store.ts`. */
type LockApp<S extends Start> = (
  transaction: Transaction,
  start: S,
  written: "lastAttemptAt",
) => Promise<LostApp | null>;

export interface ResultWriter<S extends Start> {
  /** Fails with `InstanceLockTimeoutError` if a deletion takes too long. Then the app stays due. */
  readonly recordResult: (db: Database, start: S, sync: FinishedSync) => Promise<RecordOutcome>;
  /** The same inside the transaction of `storeSync()`, so that the data and the success belong together. */
  readonly writeResult: (
    transaction: Transaction,
    start: S,
    sync: FinishedSync,
  ) => Promise<RecordOutcome>;
}

/**
 * Writes how a sync ended: the failures in a row, the error code, the last attempt and the next one (R-032
 * rules 2, 7 and 8).
 */
export function createResultWriter<S extends Start>(lockApp: LockApp<S>): ResultWriter<S> {
  const writeResult: ResultWriter<S>["writeResult"] = async (transaction, start, sync) => {
    const reason = await lockApp(transaction, start, "lastAttemptAt");
    if (reason) return { outcome: "discarded", reason };

    const { lastAttemptAt, endedAt, ...app } = await readSchedule(transaction, start.appId);
    const { startedAt } = start;
    // Another sync of the app has failed while this one ran. One incident ended both, so it counts once. After
    // a success the count is 0, and this failure is the first.
    const isCounted =
      sync.kind === "failed" &&
      app.consecutiveFailures > 0 &&
      lastAttemptAt?.getTime() !== start.lastAttemptAt?.getTime();
    const next = nextAttempt({
      consecutiveFailures: app.consecutiveFailures - (isCounted ? 1 : 0),
      end: sync,
      endedAt,
      nextSlot: nextSlot({ ...app, startedAt, endedAt }),
    });
    if (!next) return { outcome: "unchanged" };
    await transaction
      .update(apps)
      .set({ ...next, ...valuesOf(sync, startedAt) })
      .where(eq(apps.id, start.appId));
    return { outcome: "stored" };
  };

  return {
    writeResult,
    async recordResult(db, start, sync) {
      const lock = { lock: "key share", generation: start.dataGeneration } as const;
      const written = await writeWithLock(db, lock, (transaction) =>
        writeResult(transaction, start, sync),
      );
      return written.outcome === "written"
        ? written.value
        : { outcome: "discarded", reason: written.reason };
    },
  };
}

/**
 * Only after the lock on the app, in a statement of its own. A change of the interval that came first is seen
 * here, and one that comes later waits for the app and moves the new due time itself.
 */
async function readSchedule(transaction: Transaction, appId: string) {
  const [found] = await transaction
    .select({
      consecutiveFailures: apps.consecutiveFailures,
      lastAttemptAt: apps.lastAttemptAt,
      syncSlot: apps.syncSlot,
      intervalMinutes: instanceState.syncIntervalMinutes,
      endedAt: sql`clock_timestamp()`.mapWith(apps.nextSyncAt),
    })
    .from(apps)
    .crossJoin(instanceState)
    .where(eq(apps.id, appId));
  if (!found) throw new Error("The app is gone, although its row is locked.");
  return found;
}

/** What is stored besides the count and the due time. */
function valuesOf(sync: FinishedSync, startedAt: Date): Partial<typeof apps.$inferInsert> {
  switch (sync.kind) {
    case "succeeded":
      return {
        lastErrorCode: null,
        lastAttemptAt: startedAt,
        ...(sync.isFullPass && { lastFullSyncAt: startedAt }),
      };
    case "failed":
      return { lastErrorCode: sync.code, lastAttemptAt: startedAt };
    case "no_token":
      return { lastErrorCode: "connection_error" };
    default:
      return {};
  }
}
