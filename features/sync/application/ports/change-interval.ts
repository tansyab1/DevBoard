import "server-only";
import type { TablesRelationalConfig } from "drizzle-orm";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";
import type { components } from "@/platform/http/api-types.gen";

/** Any Drizzle transaction. The task that replaces this file narrows it to the type of platform/db. */
type Transaction = PgTransaction<PgQueryResultHKT, Record<string, unknown>, TablesRelationalConfig>;

/**
 * Recalculates the due times of all apps for a new interval, inside the caller's transaction, which
 * stores the interval itself. Returns the number of apps that got a new time.
 */
type ChangeSyncInterval = (
  tx: Transaction,
  input: { readonly minutes: components["schemas"]["Settings"]["syncIntervalMinutes"] },
) => Promise<number>;

/** @stub T-047 changes no due time and says so. */
export const changeSyncInterval: ChangeSyncInterval = () => Promise.resolve(0);
