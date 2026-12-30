import "server-only";
import { lookUpPackages, type PackageLookup } from "../lookup";

/**
 * Looks up the versions of the packages of one app and stores them in its own transaction. Decides
 * itself whether the repository may be looked up. Returns the number of versions that were found.
 */
type RefreshPackageVersions = (input: PackageLookup) => Promise<number>;

export const refreshPackageVersions: RefreshPackageVersions = lookUpPackages;
