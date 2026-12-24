import "server-only";
import type { TablesRelationalConfig } from "drizzle-orm";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";

/** Any Drizzle transaction. The task that replaces this file narrows it to the type of platform/db. */
type Transaction = PgTransaction<PgQueryResultHKT, Record<string, unknown>, TablesRelationalConfig>;

type ItemKind = "issue" | "pull_request";

/** What GitHub said about one item. The rules of R-027 are applied behind the port. */
export interface ItemObservation {
  readonly kind: ItemKind;
  readonly number: number;
  /** When a pull request last left draft. */
  readonly readyAt: Date | null;
  readonly firstOwnerResponseAt: Date | null;
  /** Earlier items of the same author in the repository. `null` if they were not read. */
  readonly earlierItemsOfAuthor:
    readonly { readonly kind: ItemKind; readonly isMerged: boolean }[] | null;
}

/**
 * Stores since when the items of one app wait, and who is a first-time contributor, inside the
 * caller's store transaction, after the items themselves. Returns the number of changed items.
 */
type StoreWaitingState = (
  tx: Transaction,
  input: { readonly appId: string; readonly observations: readonly ItemObservation[] },
) => Promise<number>;

/** @stub T-092 stores nothing and says so. */
export const storeWaitingState: StoreWaitingState = () => Promise.resolve(0);
