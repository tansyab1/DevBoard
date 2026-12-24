import "server-only";
import type { TablesRelationalConfig } from "drizzle-orm";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";

/** Any Drizzle transaction. The task that replaces this file narrows it to the type of platform/db. */
type Transaction = PgTransaction<PgQueryResultHKT, Record<string, unknown>, TablesRelationalConfig>;

/**
 * Deletes all data of one app inside the caller's transaction, which holds the lock of
 * `platform/db/instance-lock.ts`. Writes no exclusion. `true` only if the app was deleted.
 */
type DeleteAppData = (tx: Transaction, input: { readonly appId: string }) => Promise<boolean>;

/** @stub T-066 deletes nothing and says so. */
export const deleteAppData: DeleteAppData = () => Promise.resolve(false);
