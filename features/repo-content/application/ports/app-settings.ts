import "server-only";
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { getWebDatabase, type Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { apps, repoDocuments } from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import type { KnownPath } from "@/platform/github/graphql/repository";
import { settingsOf, warningOf, type ConfigWarning } from "../../domain/devboard-config";

export type { ConfigWarning };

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
type ApplyAppSettings = (
  tx: LockedTransaction,
  input: { readonly appId: string },
) => Promise<boolean>;

const PATH: KnownPath = ".devboard.yml";

export const readAppSettings: ReadAppSettings = async (appIds) => {
  if (appIds.length === 0) return new Map();
  const { id, configStatus: status, configLinks } = apps;
  const rows = await getWebDatabase()
    // Only `applyAppSettings` writes the links, after a check of each one.
    .select({ id, status, links: sql<AppSettings["links"]>`${configLinks}` })
    .from(apps)
    .where(
      and(inArray(id, [...appIds]), or(isNotNull(status), sql`${configLinks} <> '[]'::jsonb`)),
    );
  return new Map(rows.map((row) => [row.id, { status: row.status, links: row.links }]));
};

/** The file is the only place where the owner sets them, so there is nothing else that could win over it. */
export const applyAppSettings: ApplyAppSettings = async (tx, { appId }) => {
  const { status, links } = settingsOf(await readFile(tx, appId));
  const { id, configStatus, configLinks } = apps;
  const written = await tx
    .update(apps)
    .set({ configStatus: status, configLinks: links })
    .where(
      and(
        eq(id, appId),
        or(
          sql`${configStatus} is distinct from ${status}`,
          sql`${configLinks} <> ${JSON.stringify(links)}::jsonb`,
        ),
      ),
    )
    .returning({ id });
  return written.length > 0;
};

/** Why the file of the app is ignored, or `null` if it is not. */
export const readConfigWarning = async (appId: string): Promise<ConfigWarning | null> =>
  warningOf(await readFile(getWebDatabase(), appId));

async function readFile(db: Pick<Database, "select"> | LockedTransaction, appId: string) {
  const { source, warningCode, path } = repoDocuments;
  const [file] = await db
    .select({ source, warningCode })
    .from(repoDocuments)
    .where(and(eq(repoDocuments.appId, appId), eq(path, PATH)));
  return file;
}
