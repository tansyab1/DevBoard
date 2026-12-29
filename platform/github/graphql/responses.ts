import { z } from "zod";
import type { GithubGateway } from "../gateway";
import { id, ownerLogin, pageOf } from "../reads/fields";
import {
  COMMENTS_ARGUMENT,
  COMMENTS_FIELDS,
  commentPage,
  type ItemNode,
  type Reply,
} from "./nodes";
import { pagesOf, queryRepository, type RepositoryOptions } from "./repository";

/** Who uses DevBoard. The repository can belong to somebody else, such as an organisation. */
export interface OwnerAccount {
  readonly id: number;
  readonly login: string;
}
export interface ActivityOptions extends RepositoryOptions {
  readonly owner: OwnerAccount;
}
export const ownerSchema = z.object({ id, login: ownerLogin });

/** An issue or a pull request, with what the inbox needs to know (R-027, R-030). */
export type ActivityItem = Readonly<
  ItemNode["facts"] & {
    /** Always on GitHub's own host. */
    url: string;
    /**
     * The first comment or review of the owner. `null` if there is none, also if the item has more than 120
     * comments and none of the first 120 is one. Comments of the owner on their own items count here too.
     */
    firstOwnerResponseAt: Date | null;
  }
>;

const MORE_PAGES = 5;

const commentsQuery = (operation: string, field: string) => ({
  operation,
  query: `query ${operation}($owner: String!, $name: String!, $number: Int!, $after: String!) {
  repository(owner: $owner, name: $name) {
    databaseId
    item: ${field}(number: $number) {
      comments(${COMMENTS_ARGUMENT}, after: $after) { ${COMMENTS_FIELDS} }
    }
  }
}`,
});
const COMMENTS_QUERIES = {
  issue: commentsQuery("IssueComments", "issue"),
  pull_request: commentsQuery("PullRequestComments", "pullRequest"),
} as const;
const commentsFields = z.looseObject({ item: z.looseObject({ comments: commentPage }) });

/** Bots have no ID here, so one with the login of the owner does not count. */
function firstOf(responses: readonly Reply[], owner: OwnerAccount): Date | null {
  const times = responses.flatMap(({ userId, at }) =>
    userId === owner.id && at !== null ? [at.getTime()] : [],
  );
  return times.length === 0 ? null : new Date(Math.min(...times));
}

/** Reads more comments only if the item has more and the owner did not respond yet (ADR-0005). */
async function findResponse(
  gateway: GithubGateway,
  options: ActivityOptions,
  { facts: { kind, number }, responses, nextComments }: ItemNode,
): Promise<Date | null> {
  const found = firstOf(responses, options.owner);
  if (found || nextComments === null) return found;
  const pages = pagesOf(async (after) => {
    const { item } = await queryRepository(gateway, options, {
      ...COMMENTS_QUERIES[kind],
      variables: { number, after },
      cost: 1,
      fields: commentsFields,
    });
    return item.comments;
  }, nextComments);
  let count = 0;
  for await (const comments of pages) {
    const later = firstOf(comments, options.owner);
    count += 1;
    if (later || count === MORE_PAGES) return later;
  }
  return null;
}

export async function withResponse(
  gateway: GithubGateway,
  options: ActivityOptions,
  node: ItemNode,
): Promise<ActivityItem> {
  const { facts, address } = node;
  const path = facts.kind === "issue" ? "issues" : "pull";
  return {
    ...facts,
    url: pageOf(address, options.repository, path, facts.number),
    firstOwnerResponseAt: await findResponse(gateway, options, node),
  };
}
