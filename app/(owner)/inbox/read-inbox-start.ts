import "server-only";
import { eq, sql } from "drizzle-orm";
import { listInbox } from "@/features/inbox/application/list";
import { readInbox } from "@/features/inbox/infrastructure/list";
import type { InboxFilters } from "@/features/inbox/ui/filters/filters";
import type { InboxStart } from "@/features/inbox/ui/list/inbox-query";
import { type Database, getWebDatabase } from "@/platform/db";
import { apps } from "@/platform/db/schema";
import { logger } from "@/platform/logging";

/** The page size of the contract if nobody asks for another. */
const PAGE_SIZE = 50;

/** Never fails: without a list the browser asks the API, and shows its failure with "Retry". */
export async function readInboxStart(filters: InboxFilters): Promise<InboxStart | null> {
  try {
    const db = getWebDatabase();
    const [{ items, meta }, visible] = await Promise.all([
      listInbox({ ...filters, limit: PAGE_SIZE }, (query) => readInbox(db, query)),
      readVisibleApps(db),
    ]);
    const serverTime = meta.serverTime.toISOString();
    return { filters, page: { items, meta: { ...meta, serverTime } }, apps: visible };
  } catch (error) {
    logger.error("the inbox could not be read", {}, error);
    return null;
  }
}

/** Only the names, for the filter. */
const readVisibleApps = (db: Pick<Database, "select">) =>
  db
    .select({ id: apps.id, owner: apps.ownerLogin, name: apps.name })
    .from(apps)
    .where(eq(apps.visibility, "visible"))
    .orderBy(sql`lower(${apps.name})`, apps.ownerLogin, apps.id);
