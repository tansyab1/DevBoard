import type { z } from "zod";
import { GatewayError, type GatewayErrorCode } from "../contract";
import type { GithubGateway } from "../gateway";
import { OPEN_ITEMS_FIELDS, openItemsFields, readActivity } from "./activity";
import {
  DEFAULT_BRANCH_FIELDS,
  defaultBranchFields,
  pickDefaultBranch,
  queryRepository,
  readDefaultBranch,
  requireValid,
  type DefaultBranch,
} from "./repository";
import { ownerSchema, type ActivityItem, type ActivityOptions } from "./responses";

/**
 * GitHub counts 1 request for each list and 1 for each connection of an item: with 33 issues and 33 pull
 * requests at most 136. It divides by 100 and rounds, so this costs 1 point, as each of the three queries does
 * that it stands for.
 */
const FIRST_SYNC_QUERY = `query FirstSync($owner: String!, $name: String!, $ownerLogin: String!) {
  repository(owner: $owner, name: $name) {
    databaseId
    ${DEFAULT_BRANCH_FIELDS}
    ${OPEN_ITEMS_FIELDS}
  }
}`;
const fields = defaultBranchFields.and(openItemsFields);

/** What GitHub answers when it ends a query that takes too long. */
const ENDED_BY_GITHUB: readonly (number | undefined)[] = [502, 504];

/**
 * What can come from the size of the query: too many resources, an answer that lacks a part, or no answer in
 * time. Smaller queries can still work then.
 */
const TOO_HEAVY: ReadonlySet<GatewayErrorCode> = new Set<GatewayErrorCode>([
  "graphql_errors",
  "invalid_response",
  "timeout",
]);

/**
 * `null` if the query was too heavy. The gateway has retried it before, and has asked whether GitHub has an
 * outage, where ADR-0005 wants that: a `502` or a `504` can mean both.
 */
async function readTogether(
  gateway: GithubGateway,
  options: ActivityOptions,
): Promise<z.infer<typeof fields> | null> {
  try {
    return await queryRepository(gateway, options, {
      operation: "FirstSync",
      query: FIRST_SYNC_QUERY,
      variables: { ownerLogin: options.owner.login },
      cost: 1,
      fields,
    });
  } catch (error) {
    if (!(error instanceof GatewayError)) throw error;
    if (TOO_HEAVY.has(error.code) || ENDED_BY_GITHUB.includes(error.status)) return null;
    throw error;
  }
}

export interface FirstSync {
  readonly branch: DefaultBranch;
  /** All open ones. */
  readonly items: readonly ActivityItem[];
}

/**
 * The default branch and all open items, for the first sync of an app: one request instead of three, because
 * the import has to read many apps in 2 minutes (R-005). A repository that is too heavy for it is read in the
 * three parts, so the import does not fail for that.
 */
export async function readFirstSync(
  gateway: GithubGateway,
  options: ActivityOptions,
): Promise<FirstSync> {
  requireValid(ownerSchema, options.owner);
  const first = await readTogether(gateway, options);
  const branch = first ? pickDefaultBranch(first) : await readDefaultBranch(gateway, options);
  const items = await readActivity(gateway, {
    ...options,
    changedSince: null,
    ...(first && { first }),
  });
  return { branch, items };
}
