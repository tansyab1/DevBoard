import "server-only";
import type { TablesRelationalConfig } from "drizzle-orm";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";
import type { components } from "@/platform/http/api-types.gen";

/** Any Drizzle transaction. The task that replaces this file narrows it to the type of platform/db. */
type Transaction = PgTransaction<PgQueryResultHKT, Record<string, unknown>, TablesRelationalConfig>;

/**
 * Starts a run for the apps inside the caller's transaction, or returns the matching run that is
 * still active (`isNew: false`). `null` means that there is no run.
 */
type StartSyncRun = (
  tx: Transaction,
  input: {
    readonly kind: components["schemas"]["SyncRun"]["kind"];
    readonly appIds: readonly string[];
  },
) => Promise<{ readonly runId: string; readonly isNew: boolean } | null>;

/** @stub T-054 starts no run and says so. */
export const startSyncRun: StartSyncRun = () => Promise.resolve(null);
