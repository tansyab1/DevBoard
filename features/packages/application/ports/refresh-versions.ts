import "server-only";

/**
 * Looks up the versions of the packages of one app and stores them in its own transaction. Decides
 * itself whether the repository may be looked up. Returns the number of versions that were stored.
 */
type RefreshPackageVersions = (input: { readonly appId: string }) => Promise<number>;

/** @stub T-086 asks no registry and stores nothing. */
export const refreshPackageVersions: RefreshPackageVersions = () => Promise.resolve(0);
