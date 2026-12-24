import { getTableColumns } from "drizzle-orm";
import type { PgInsertValue, PgTable } from "drizzle-orm/pg-core";
import type { Database } from "@/platform/db";
import {
  readInstanceState,
  signInWithLock,
  writeWithLock,
  type LockedTransaction,
} from "@/platform/db/instance-lock";
import { instanceState, ownerProfile } from "@/platform/db/schema";

/** The protocol of PostgreSQL counts the values of one statement in 16 bits. */
const MAX_VALUES = 65_535;
/** Smaller than that limit needs, so that a statement stays far below the 5 seconds of the pool. */
const MAX_ROWS = 1_000;

/** What the first sign-in and the set-up leave behind. Before it, the lock refuses every other write. */
export async function signInOwner(
  database: Database,
  profile: typeof ownerProfile.$inferInsert,
): Promise<void> {
  await signInWithLock(database, async (transaction) => {
    await transaction.insert(ownerProfile).values(profile);
    await transaction.update(instanceState).set({ status: "active" });
  });
}

/**
 * One transaction with the lock of an import, which every kind of row may use. Keep the order of
 * platform/db/instance-lock.ts: apps by ID, then runs, items and people, then the other children.
 */
export async function writeRows(
  database: Database,
  write: (transaction: LockedTransaction<"no key update">) => Promise<void>,
): Promise<void> {
  const { dataGeneration } = await readInstanceState(database);
  const lock = { lock: "no key update", generation: dataGeneration } as const;
  const result = await writeWithLock(database, lock, write);
  if (result.outcome === "refused") throw new Error(`No row was written: ${result.reason}.`);
}

/** As few statements as the limits allow. */
export async function insertRows<T extends PgTable>(
  transaction: LockedTransaction,
  table: T,
  rows: readonly PgInsertValue<T>[],
): Promise<void> {
  const columns = Object.keys(getTableColumns(table)).length;
  const size = Math.min(MAX_ROWS, Math.floor(MAX_VALUES / columns));
  for (let start = 0; start < rows.length; start += size) {
    await transaction.insert(table).values(rows.slice(start, start + size));
  }
}
