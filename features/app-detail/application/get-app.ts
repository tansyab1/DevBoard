import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/platform/db";
import { apps, packages } from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";

type Schemas = components["schemas"];
type App = Schemas["App"];
type Package = Pick<typeof packages.$inferSelect, "registry" | "name"> & { version: string | null };

export interface ShownLink extends Readonly<Schemas["Link"]> {
  /** Of a page of npm or PyPI, with the version if the last lookup found one. */
  readonly package?: Pick<Package, "registry" | "version">;
}

/** What the header of S3 shows of an app. */
export interface ShownApp extends Pick<
  App,
  | "id"
  | "owner"
  | "name"
  | "description"
  | "topics"
  | "status"
  | "statusSource"
  | "lastCommitAt"
  | "freshness"
> {
  /** `null` until GitHub has given them. */
  readonly stars: number | null;
  readonly forks: number | null;
  readonly licence: string | null;
  /** Why the last sync failed, also if that is not yet the sync error state (R-034, R-036). */
  readonly lastSyncError: Schemas["SyncErrorCode"] | null;
  readonly links: readonly ShownLink[];
}

export type FoundApp =
  /** `listed` is the app as the overview has it, so that "Undo" can put it back there. */
  | { readonly state: "visible"; readonly app: ShownApp; readonly listed: App }
  | { readonly state: "hidden"; readonly id: string; readonly owner: string; readonly name: string }
  | { readonly state: "unknown" };

export interface GetAppParts {
  readonly db: Pick<Database, "select">;
  /** Status, links and freshness as the overview shows them, or `null` if the app is not visible any more. */
  readonly readListedApp: (id: string) => Promise<App | null>;
}

/** All that GitHub allows. An address of a page can hold anything. */
const NAME = /^[\w.-]{1,100}$/;
const ADDRESSES = { npm: "https://www.npmjs.com/package/", pypi: "https://pypi.org/project/" };

export interface AppAddress {
  readonly owner: string;
  readonly name: string;
}

const isName = ({ owner, name }: AppAddress) => NAME.test(owner) && NAME.test(name);
/** The unique index `apps_full_name`. */
const isAt = ({ owner, name }: AppAddress) =>
  and(
    eq(sql`lower(${apps.ownerLogin})`, sql`lower(${owner})`),
    eq(sql`lower(${apps.name})`, sql`lower(${name})`),
  );

/** What a tab needs to know of its app. */
export type TabApp = Pick<App, "id" | "owner" | "name">;

/** The visible app at an address for a tab, without what only the header shows. */
export async function findVisibleApp(
  address: AppAddress,
  db: GetAppParts["db"],
): Promise<TabApp | null> {
  if (!isName(address)) return null;
  const [found] = await db
    .select({ id: apps.id, owner: apps.ownerLogin, name: apps.name })
    .from(apps)
    .where(and(isAt(address), eq(apps.visibility, "visible")));
  return found ?? null;
}

/**
 * The app at `/apps/{owner}/{repo}`. Upper and lower case do not matter, as on GitHub. The number of queries
 * never depends on the data.
 */
export async function getApp(
  address: AppAddress,
  { db, readListedApp }: GetAppParts,
): Promise<FoundApp> {
  if (!isName(address)) return { state: "unknown" };
  const [found] = await db
    .select({
      ...{ id: apps.id, owner: apps.ownerLogin, name: apps.name, visibility: apps.visibility },
      ...{ stars: apps.stars, forks: apps.forks, licence: apps.licence },
      lastErrorCode: apps.lastErrorCode,
    })
    .from(apps)
    .where(isAt(address));
  if (!found) return { state: "unknown" };
  const { id, owner, name, visibility, stars, forks, licence, lastErrorCode } = found;
  if (visibility === "hidden") return { state: "hidden", id, owner, name };

  const [listed, versions] = await Promise.all([readListedApp(id), readVersions(db, id)]);
  // Hidden or purged since the first query.
  if (!listed) return { state: "unknown" };
  const { description, topics, status, statusSource, lastCommitAt, freshness } = listed;
  return {
    state: "visible",
    listed,
    app: {
      ...{ id, owner, name, description, topics, status, statusSource, lastCommitAt, freshness },
      ...{ stars, forks, licence },
      // A long outage stops an app without a failure of its own.
      lastSyncError: freshness.errorCode ?? lastErrorCode,
      links: listed.links.map((link) => withPackage(link, versions)),
    },
  };
}

const readVersions = (db: GetAppParts["db"], appId: string): Promise<Package[]> =>
  db
    .select({
      registry: packages.registry,
      name: packages.name,
      // After a failed lookup, the version of an earlier one can be old (R-022).
      version: sql<
        string | null
      >`case when ${packages.lookupStatus} = 'found' then ${packages.latestVersion} end`,
    })
    .from(packages)
    .where(eq(packages.appId, appId));

/** Finds the package by its address, because a link of `.devboard.yml` has a label of its own. */
function withPackage(link: Schemas["Link"], versions: readonly Package[]): ShownLink {
  const address = URL.parse(link.url)?.href.replace(/\/$/, "");
  const found = versions.find(({ registry, name }) => address === ADDRESSES[registry] + name);
  return found ? { ...link, package: { registry: found.registry, version: found.version } } : link;
}
