import "server-only";
import type { TablesRelationalConfig } from "drizzle-orm";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";

/** Any Drizzle transaction. The task that replaces this file narrows it to the type of platform/db. */
type Transaction = PgTransaction<PgQueryResultHKT, Record<string, unknown>, TablesRelationalConfig>;

/**
 * Called after each daily full pass, inside the transaction that ends the sync. Queues the star
 * backfill of the app if ADR-0005 asks for one. `true` only if a job was queued.
 */
type QueueStarBackfill = (tx: Transaction, input: { readonly appId: string }) => Promise<boolean>;

/** @stub T-089 queues nothing and says so. */
export const queueStarBackfill: QueueStarBackfill = () => Promise.resolve(false);
