import "server-only";
import type { TablesRelationalConfig } from "drizzle-orm";
import type { PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";
import type { components } from "@/platform/http/api-types.gen";

/** Any Drizzle transaction. The task that replaces this file narrows it to the type of platform/db. */
type Transaction = PgTransaction<PgQueryResultHKT, Record<string, unknown>, TablesRelationalConfig>;

type Schemas = components["schemas"];

/** What the `.devboard.yml` of one app sets. */
export interface AppSettings {
  /** `null` if the file sets no status, so the derived one counts. */
  readonly status: Schemas["AppStatus"] | null;
  /** They replace derived links of the same type. */
  readonly links: readonly Schemas["Link"][];
}

/**
 * The settings by app ID, read with a fixed number of queries. An app without a valid
 * `.devboard.yml` is not in the map.
 */
type ReadAppSettings = (appIds: readonly string[]) => Promise<ReadonlyMap<string, AppSettings>>;

/**
 * Takes over the `.devboard.yml` that `storeDocuments` left in the same transaction, or removes the
 * old settings if the file is gone. `true` only if settings were written or removed.
 */
type ApplyAppSettings = (tx: Transaction, input: { readonly appId: string }) => Promise<boolean>;

/** @stub T-080 finds no settings, so every status stays the derived one. */
export const readAppSettings: ReadAppSettings = () => Promise.resolve(new Map());

/** @stub T-080 stores nothing and says so. */
export const applyAppSettings: ApplyAppSettings = () => Promise.resolve(false);
