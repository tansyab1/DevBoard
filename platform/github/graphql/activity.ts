import { z } from "zod";
import { GatewayError, type GithubGateway } from "../gateway";
import { id, itemNumber } from "../reads/fields";
import { MOST_PAGES, PAGE_SIZE } from "../reads/pages";
import {
  ISSUE_FIELDS,
  issueSchema,
  PULL_REQUEST_FIELDS,
  pullRequestSchema,
  type ItemNode,
} from "./nodes";
import {
  PAGE_INFO,
  connectionPage,
  pagesOf,
  queryRepository,
  requireRepository,
  requireValid,
  type Page,
} from "./repository";
import { ownerSchema, withResponse, type ActivityItem, type ActivityOptions } from "./responses";

/**
 * Items on one page. GitHub counts 1 request for the list and 1 for each connection of an item: 3 of a pull
 * request, 1 of an issue. With 33 that makes 100 and 34 at most, so each page costs 1 point. Larger pages
 * cost no less for each item, and GitHub warns of queries that ask for thousands of objects.
 */
const ITEMS = 33;
const COST = 1;
/** As many items as a list of REST may have, whose pages are larger. */
const MOST_ITEM_PAGES = Math.ceil((MOST_PAGES * PAGE_SIZE) / ITEMS);

const ISSUES_QUERY = `query Issues(
  $owner: String!, $name: String!, $after: String, $filter: IssueFilters!
) {
  repository(owner: $owner, name: $name) {
    databaseId
    items: issues(
      first: ${ITEMS}, after: $after, filterBy: $filter
      orderBy: { field: CREATED_AT, direction: ASC }
    ) { nodes { ${ISSUE_FIELDS} } ${PAGE_INFO} }
  }
}`;
const PULL_REQUESTS_QUERY = `query PullRequests(
  $owner: String!, $name: String!, $after: String, $ownerLogin: String!
  $states: [PullRequestState!]!, $order: IssueOrder!
) {
  repository(owner: $owner, name: $name) {
    databaseId
    items: pullRequests(first: ${ITEMS}, after: $after, states: $states, orderBy: $order) {
      nodes { ${PULL_REQUEST_FIELDS} } ${PAGE_INFO}
    }
  }
}`;
const listOf = <T>(node: z.ZodType<T>) => z.looseObject({ items: connectionPage(node) });
/** The first pages of the open items, in the order in which the queries above go on. */
export const OPEN_ITEMS_FIELDS = `issues(
      first: ${ITEMS}, filterBy: { states: [OPEN] }, orderBy: { field: CREATED_AT, direction: ASC }
    ) { nodes { ${ISSUE_FIELDS} } ${PAGE_INFO} }
    pullRequests(
      first: ${ITEMS}, states: [OPEN], orderBy: { field: CREATED_AT, direction: ASC }
    ) { nodes { ${PULL_REQUEST_FIELDS} } ${PAGE_INFO} }`;
// Keeps nothing else, because the fields as they came would clash with those that others have checked.
export const openItemsFields = z.object({
  issues: connectionPage(issueSchema),
  pullRequests: connectionPage(pullRequestSchema),
});
type OpenItems = Readonly<z.infer<typeof openItemsFields>>;
const issueList = listOf(issueSchema);
const pullRequestList = listOf(pullRequestSchema);

type ReadPage<T> = (after: string | null) => Promise<Page<T>>;
/** The first page has no place. */
const place = (after: string | null) => after !== null && { after };

/** GitHub's times are whole seconds. The part that is cut off makes the limit earlier. */
const toSeconds = (date: Date): string => date.toISOString().replace(/\.\d+Z$/, "Z");

/** GitHub leaves out the older ones itself. New issues come last, so they move none to another page. */
function issuePages(
  gateway: GithubGateway,
  options: ActivityOptions,
  limit: string | null,
): ReadPage<ItemNode> {
  // A field of the filter that is `null` can mean something to GitHub, so there is none.
  const filter =
    limit === null ? { states: ["OPEN"] } : { states: ["OPEN", "CLOSED"], since: limit };
  return async (after) => {
    const { items } = await queryRepository(gateway, options, {
      operation: "Issues",
      query: ISSUES_QUERY,
      variables: { filter, ...place(after) },
      cost: COST,
      fields: issueList,
    });
    return items;
  };
}

/** Pull requests cannot be filtered by date. With a limit they are read newest first until an older one. */
function pullRequestPages(
  gateway: GithubGateway,
  options: ActivityOptions,
  limit: string | null,
): ReadPage<ItemNode> {
  const variables =
    limit === null
      ? { states: ["OPEN"], order: { field: "CREATED_AT", direction: "ASC" } }
      : {
          states: ["OPEN", "CLOSED", "MERGED"],
          order: { field: "UPDATED_AT", direction: "DESC" },
        };
  return async (after) => {
    const { items } = await queryRepository(gateway, options, {
      operation: "PullRequests",
      query: PULL_REQUESTS_QUERY,
      variables: { ...variables, ownerLogin: options.owner.login, ...place(after) },
      cost: COST,
      fields: pullRequestList,
    });
    if (limit === null) return items;
    const oldest = new Date(limit);
    const nodes = items.nodes.filter(({ facts }) => facts.updatedAt >= oldest);
    return { nodes, next: nodes.length < items.nodes.length ? null : items.next };
  };
}

/** What `read` gives, or `null` if the item is gone. */
async function unlessGone<T>(
  gateway: GithubGateway,
  options: ActivityOptions,
  read: () => Promise<T>,
): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof GatewayError) || error.code !== "not_found") throw error;
    // It can also be the repository that is not found, and then nothing is known about the item.
    await requireRepository(gateway, options);
    return null;
  }
}

/**
 * The issues and pull requests that changed at `changedSince` or later, in every state. With `null`, all
 * open ones: for the first sync and for the daily full pass (ADR-0005).
 *
 * All pages are read. If one is missing or has errors, the read fails, because items on it would look
 * unchanged or deleted. An item that changes during the read can be missing; the next sync finds it. One that
 * is deleted before all its comments were read is left out.
 */
export async function readActivity(
  gateway: GithubGateway,
  options: ActivityOptions & {
    /** `last_synced_at` minus 10 minutes. */
    readonly changedSince: Date | null;
    /** The first pages, if they were read already. Only for the open items, because of their order. */
    readonly first?: OpenItems;
  },
): Promise<readonly ActivityItem[]> {
  requireValid(ownerSchema, options.owner);
  const limit = options.changedSince && toSeconds(options.changedSince);
  // One number belongs to one item. The version that was read last stays.
  const byNumber = new Map<number, ItemNode>();
  for (const [pages, first] of [
    [issuePages, options.first?.issues],
    [pullRequestPages, options.first?.pullRequests],
  ] as const) {
    const read = pages(gateway, options, limit);
    const next: ReadPage<ItemNode> = (after) =>
      first && after === null ? Promise.resolve(first) : read(after);
    for await (const nodes of pagesOf(next, null, MOST_ITEM_PAGES)) {
      for (const node of nodes) byNumber.set(node.facts.number, node);
    }
  }
  const items: ActivityItem[] = [];
  // One after the other, as GitHub recommends.
  for (const node of byNumber.values()) {
    const item = await unlessGone(gateway, options, () => withResponse(gateway, options, node));
    if (item) items.push(item);
  }
  return items;
}

// Keeps nothing else, because the fields as they came would clash with those of the node that were checked.
const located = z.object({ repository: z.object({ databaseId: id }) });
const ISSUE_QUERY = `query Issue($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    databaseId
    item: issue(number: $number) { repository { databaseId } ${ISSUE_FIELDS} }
  }
}`;
const PULL_REQUEST_QUERY = `query PullRequest(
  $owner: String!, $name: String!, $number: Int!, $ownerLogin: String!
) {
  repository(owner: $owner, name: $name) {
    databaseId
    item: pullRequest(number: $number) { repository { databaseId } ${PULL_REQUEST_FIELDS} }
  }
}`;
const itemOf = <T>(node: z.ZodType<T>) =>
  z.looseObject({ item: z.intersection(located, node).nullable() });

function queryItem(
  gateway: GithubGateway,
  options: ActivityOptions & Pick<ActivityItem, "kind" | "number">,
) {
  const { kind, number, owner } = options;
  return kind === "issue"
    ? queryRepository(gateway, options, {
        operation: "Issue",
        query: ISSUE_QUERY,
        variables: { number },
        cost: COST,
        fields: itemOf(issueSchema),
      })
    : queryRepository(gateway, options, {
        operation: "PullRequest",
        query: PULL_REQUEST_QUERY,
        variables: { number, ownerLogin: owner.login },
        cost: COST,
        fields: itemOf(pullRequestSchema),
      });
}

/**
 * One item, or `null` if GitHub does not have it in this repository: it was deleted, or moved to another one.
 *
 * GitHub documents only for REST that a moved issue leads to its new place. If GraphQL does the same, the
 * item names another repository. If not, it is not found, and so is a deleted one.
 */
export async function readActivityItem(
  gateway: GithubGateway,
  options: ActivityOptions & Pick<ActivityItem, "kind" | "number">,
): Promise<ActivityItem | null> {
  requireValid(ownerSchema, options.owner);
  requireValid(itemNumber, options.number);
  return unlessGone(gateway, options, async () => {
    const { item } = await queryItem(gateway, options);
    if (item?.repository.databaseId !== options.repositoryId) return null;
    return withResponse(gateway, options, item);
  });
}
