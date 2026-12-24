import "server-only";
import { sql } from "drizzle-orm";
import { getWebDatabase } from "@/platform/db";

/** The clock of the database, from which every age on a page counts (R-036). */
export async function readServerTime(): Promise<Date> {
  const { rows } = await getWebDatabase().execute<{ milliseconds: number }>(
    sql`select (extract(epoch from now()) * 1000)::float8 as milliseconds`,
  );
  const [row] = rows;
  if (!row) throw new Error("The database gave no time.");
  return new Date(row.milliseconds);
}
