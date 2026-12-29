import { defineConfig } from "drizzle-kit";

/**
 * Only for `drizzle-kit generate`, which drafts SQL from the schema. Snapshots are not kept in the
 * repository, so it has nothing to compare with and drafts every table. The finished SQL file is what
 * counts, and a test compares it with the Drizzle schema (ADR-0007). It connects to no database, so no
 * address is read here.
 *
 *   NODE_OPTIONS=--conditions=react-server pnpm exec drizzle-kit generate --name <name>
 *
 * Without the condition, `server-only` in the schema files throws. Then move the new file to
 * `db/migrations/<n>_<name>/up.sql`, with the next free number of the folder, and write a `down.sql`
 * beside it. `db/migrate.ts` runs both.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./platform/db/schema/index.ts",
  out: "./db/migrations",
});
