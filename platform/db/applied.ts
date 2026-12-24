import "server-only";
import { pgSchema, text } from "drizzle-orm/pg-core";

/**
 * Which migrations have run. The runner creates this table itself, before the first migration. It is not
 * part of `schema/`, because drizzle-kit would then create it a second time.
 */
export const applied = pgSchema("migrations").table("applied", {
  name: text().primaryKey(),
  checksum: text().notNull(),
});
