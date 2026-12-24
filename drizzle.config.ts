import { defineConfig } from "drizzle-kit";

/**
 * Only for `drizzle-kit generate`. It compares the schema with the snapshots in `db/migrations/meta/`
 * and writes SQL. It connects to no database, so no address is read here.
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
