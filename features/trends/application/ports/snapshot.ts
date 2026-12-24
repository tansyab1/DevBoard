import "server-only";
import type { TablesRelationalConfig } from "drizzle-orm";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";

/** Any Drizzle transaction. The task that replaces this file narrows it to the type of platform/db. */
type Transaction = PgTransaction<PgQueryResultHKT, Record<string, unknown>, TablesRelationalConfig>;

/**
 * Writes the numbers of one app for one UTC day (`YYYY-MM-DD`) inside the caller's transaction.
 * `true` only if a row was written.
 */
type WriteSnapshot = (
  tx: Transaction,
  input: { readonly appId: string; readonly day: string },
) => Promise<boolean>;

/** @stub T-060 writes nothing and says so. */
export const writeSnapshot: WriteSnapshot = () => Promise.resolve(false);
