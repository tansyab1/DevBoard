import "server-only";
import type { TablesRelationalConfig } from "drizzle-orm";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";

/** Any Drizzle transaction. The task that replaces this file narrows it to the type of platform/db. */
type Transaction = PgTransaction<PgQueryResultHKT, Record<string, unknown>, TablesRelationalConfig>;

/**
 * Queues a sync of an app that became visible again, inside the caller's transaction. `true` only
 * if a job was queued.
 */
type QueueAppSync = (tx: Transaction, input: { readonly appId: string }) => Promise<boolean>;

/** @stub T-053 queues nothing and says so. */
export const queueAppSync: QueueAppSync = () => Promise.resolve(false);
