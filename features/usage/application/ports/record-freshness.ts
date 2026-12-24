import "server-only";

/**
 * Makes the freshness check of one tick and stores it in its own transaction. `true` only if the
 * check was stored.
 */
type RecordFreshnessCheck = (input: { readonly now: Date }) => Promise<boolean>;

/** @stub T-115 checks nothing and says so. */
export const recordFreshnessCheck: RecordFreshnessCheck = () => Promise.resolve(false);
