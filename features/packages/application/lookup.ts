import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/platform/db";
import type { LockedTransaction } from "@/platform/db/instance-lock";
import { apps, packages, repoDocuments } from "@/platform/db/schema";
import type { GithubGateway } from "@/platform/github/gateway";
import { readRepository } from "@/platform/github/reads";
import { detectPackages, type PackageName } from "../domain/detect";

/** What a registry said about one package. */
type Answer =
  | { readonly status: "found"; readonly version: string }
  | { readonly status: "not_published" | "failed" };

const MANIFESTS = ["package.json", "pyproject.toml"];

/** What the job hands over. The features do not know each other's use cases (architecture §5). */
export interface PackageLookup {
  readonly database: Database;
  /** Only for the question whether the repository is public. */
  readonly gateway: GithubGateway;
  /** Asks a registry once. It gets the package and never the gateway, so no token of GitHub can go there. */
  readonly ask: (item: PackageName, options: { readonly signal: AbortSignal }) => Promise<Answer>;
  /** Who pays GitHub, for which repository, and when to stop. */
  readonly request: Omit<Parameters<typeof readRepository>[1], "validator" | "signal"> & {
    readonly signal: AbortSignal;
  };
  readonly appId: string;
  /** Runs the write only if the app is still as it was before the requests, and with the lock of a sync. */
  readonly store: (write: (transaction: LockedTransaction) => Promise<void>) => Promise<void>;
}

type Found = Pick<typeof packages.$inferInsert, "latestVersion"> &
  PackageName & { readonly lookupStatus: NonNullable<typeof packages.$inferInsert.lookupStatus> };

/**
 * Finds the packages in the stored files of an app and asks the registries for their latest versions (R-022).
 * The name of a package of a private repository is never sent (R-023, ADR-0006). Returns the number of versions
 * that were found.
 *
 * It fails, and asks and stores nothing, if GitHub does not say whether the repository is public. A registry
 * that fails is no failure: the package is then stored without a version.
 */
export async function lookUpPackages(lookup: PackageLookup): Promise<number> {
  const { appId } = lookup;
  const { isPrivate, names } = await readPackages(lookup);
  const mayAsk = names.length > 0 && !isPrivate && (await isPublic(lookup));
  const found = mayAsk ? await askRegistries(lookup, names) : names.map(notChecked);
  let versions = 0;
  await lookup.store(async (transaction) => {
    // A sync can have found out during the lookup that the repository is private. `store` has locked the row
    // of the app as a sync does, so this is the last word.
    const isStillPublic = !(await isStoredAsPrivate(transaction, appId));
    const kept = isStillPublic ? found : names.map(notChecked);
    await replacePackages(transaction, appId, kept);
    versions = kept.filter(({ lookupStatus }) => lookupStatus === "found").length;
  });
  return versions;
}

const notChecked = (name: PackageName): Found => ({
  ...name,
  latestVersion: null,
  lookupStatus: "private_not_checked",
});

/** An app that is gone counts as private, so that nothing is sent. */
async function isStoredAsPrivate(
  database: Pick<Database, "select">,
  appId: string,
): Promise<boolean> {
  const [app] = await database
    .select({ isPrivate: apps.isPrivate })
    .from(apps)
    .where(eq(apps.id, appId));
  return app?.isPrivate !== false;
}

async function readPackages({ database, appId }: Pick<PackageLookup, "database" | "appId">) {
  const files = await database
    .select({ path: repoDocuments.path, source: repoDocuments.source })
    .from(repoDocuments)
    .where(and(eq(repoDocuments.appId, appId), inArray(repoDocuments.path, MANIFESTS)));
  return { isPrivate: await isStoredAsPrivate(database, appId), names: detectPackages(files) };
}

/**
 * Right before the lookup, because the stored answer can be older than a change on GitHub. Without a validator,
 * so that GitHub gives the whole answer. It fails if another repository has the name now.
 */
async function isPublic({ gateway, request }: PackageLookup): Promise<boolean> {
  const answer = await readRepository(gateway, request);
  return answer.isChanged && !answer.data.isPrivate;
}

/** Both at the same time, so that two silent registries cost 10 seconds and not 20. */
function askRegistries(
  { ask, request: { signal } }: PackageLookup,
  names: readonly PackageName[],
): Promise<Found[]> {
  return Promise.all(
    names.map(async (name): Promise<Found> => {
      const answer = await ask(name, { signal });
      const latestVersion = answer.status === "found" ? answer.version : null;
      return { ...name, latestVersion, lookupStatus: answer.status };
    }),
  );
}

/** The files say which packages there are, so another one that is stored is gone. */
async function replacePackages(
  transaction: LockedTransaction,
  appId: string,
  found: readonly Found[],
): Promise<void> {
  await transaction.delete(packages).where(eq(packages.appId, appId));
  if (found.length === 0) return;
  const checkedAt = sql`now()`;
  await transaction.insert(packages).values(
    found.map((item) => ({
      ...item,
      appId,
      checkedAt: item.lookupStatus === "private_not_checked" ? null : checkedAt,
    })),
  );
}
