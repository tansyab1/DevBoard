import "server-only";
import type { TablesRelationalConfig } from "drizzle-orm";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";

/** Any Drizzle transaction. The task that replaces this file narrows it to the type of platform/db. */
type Transaction = PgTransaction<PgQueryResultHKT, Record<string, unknown>, TablesRelationalConfig>;

/** One of the known files of a repository (ADR-0005). */
export interface RepositoryDocument {
  readonly path: string;
  readonly blobSha: string;
  readonly byteSize: number;
  /** `null` if the file was not downloaded, because it is too large. */
  readonly source: string | null;
}

/**
 * Stores the documents of one app inside the caller's store transaction, and opens none itself.
 * Returns the number of documents that were written.
 */
type StoreDocuments = (
  tx: Transaction,
  input: { readonly appId: string; readonly documents: readonly RepositoryDocument[] },
) => Promise<number>;

/** @stub T-051 stores nothing and says so. */
export const storeDocuments: StoreDocuments = () => Promise.resolve(0);
