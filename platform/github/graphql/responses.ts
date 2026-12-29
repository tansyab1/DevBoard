import { z } from "zod";
import { GatewayError, type GithubGateway } from "../gateway";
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
     * The first comment or review of the owner, or `null`. Of an item with more than 120 comments only the first
     * 120 are looked at. Of an item by the owner or a bot, which never waits, only the first 20.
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
const commentsFields = z.looseObject({
  item: z.looseObject({ comments: commentPage }).nullable(),
});

/** Bots have no ID here, so one with the login of the owner does not count. */
function firstOf(replies: readonly Reply[], owner: OwnerAccount): Date | null {
  const times = replies.filter(({ userId }) => userId === owner.id).map(({ at }) => at.getTime());
  return times.length === 0 ? null : new Date(Math.min(...times));
}

/** Only a community item waits for the owner or has a time of response (architecture §6). */
const isCommunityItem = ({ author }: ItemNode["facts"], owner: OwnerAccount): boolean =>
  !author?.isBot && author?.id !== owner.id;

/**
 * The first comment or review of the owner. More comments are read only for a community item, and only while
 * one of them could be the first response: until a comment of the owner, or until the comments, which come
 * oldest first, go up to the owner's first review.
 *
 * After 5 more pages the search ends (ADR-0005). Then a review counts, although an earlier comment of the
 * owner can be among those that were not read.
 */
async function findResponse(
  gateway: GithubGateway,
  options: ActivityOptions,
  { facts, comments, reviews }: ItemNode,
): Promise<Date | null> {
  const { owner } = options;
  const { kind, number } = facts;
  const review = firstOf(reviews, owner);
  const isSettled = (read: readonly Reply[]) =>
    read.some(({ userId, at }) => userId === owner.id || (review !== null && at >= review));
  const firstWith = (read: readonly Reply[]) => firstOf([...reviews, ...read], owner);

  const found = firstWith(comments.nodes);
  if (comments.next === null || !isCommunityItem(facts, owner) || isSettled(comments.nodes)) {
    return found;
  }
  const pages = pagesOf(async (after) => {
    const { item } = await queryRepository(gateway, options, {
      ...COMMENTS_QUERIES[kind],
      variables: { number, after },
      cost: 1,
      fields: commentsFields,
    });
    if (item === null) throw new GatewayError("not_found");
    return item.comments;
  }, comments.next);
  let count = 0;
  for await (const more of pages) {
    count += 1;
    if (isSettled(more) || count === MORE_PAGES) return firstWith(more);
  }
  return review;
}

/** Fails with `not_found` if the item is gone when more of its comments are read. */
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
