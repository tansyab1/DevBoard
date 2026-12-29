import { z } from "zod";
import { id, itemNumber, personFields, time, title, toPerson } from "../reads/fields";
import { PAGE_INFO, connectionPage } from "./repository";

/*
 * The parts of an issue and of a pull request that DevBoard reads, as GraphQL and as schemas. The queries are
 * fixed texts. Whatever comes from outside goes into their variables.
 */

/** Comments on one page. With 5 more pages, 120 are read at most (ADR-0005). */
const COMMENTS = 20;
/** Reviews of the owner. GitHub lists the oldest first; that is not documented, so more than one is read. */
const REVIEWS = 10;

/** Enough to tell whether it is the owner. */
const RESPONDER = "author { __typename ... on User { databaseId } }";
export const COMMENTS_ARGUMENT = `first: ${COMMENTS}`;
export const COMMENTS_FIELDS = `nodes { createdAt ${RESPONDER} } ${PAGE_INFO}`;

const COMMON_FIELDS = `
  number title url state createdAt updatedAt closedAt
  author {
    __typename login avatarUrl
    ... on User { databaseId }
    ... on Bot { databaseId }
    ... on Organization { databaseId }
  }
  comments(${COMMENTS_ARGUMENT}) { ${COMMENTS_FIELDS} }`;
export const ISSUE_FIELDS = COMMON_FIELDS;
/** `$ownerLogin` must be a variable of the query. */
export const PULL_REQUEST_FIELDS = `${COMMON_FIELDS}
  isDraft mergedAt
  reviews(first: ${REVIEWS}, author: $ownerLogin) { nodes { submittedAt ${RESPONDER} } }
  timelineItems(last: 1, itemTypes: [READY_FOR_REVIEW_EVENT]) {
    nodes { ... on ReadyForReviewEvent { createdAt } }
  }`;

/**
 * The ID of the user, or `null` for a bot, another kind of account, and one that was deleted. A user without
 * an ID fails the answer: nobody can say whether it was the owner.
 */
const responder = z
  .union([
    z
      .looseObject({ __typename: z.literal("User"), databaseId: id })
      .transform(({ databaseId }) => databaseId),
    z.looseObject({ __typename: z.string().regex(/^(?!User$)/) }).transform(() => null),
  ])
  .nullable();

export interface Reply {
  readonly userId: number | null;
  /** `null` if a review was not submitted yet. */
  readonly at: Date | null;
}
const comment = z
  .looseObject({ author: responder, createdAt: time })
  .transform(({ author, createdAt }): Reply => ({ userId: author, at: createdAt }));
const review = z
  .looseObject({ author: responder, submittedAt: time.nullable() })
  .transform(({ author, submittedAt }): Reply => ({ userId: author, at: submittedAt }));

export const commentPage = connectionPage(comment);

const BOT = "Bot";
const BOT_SUFFIX = "[bot]";
/**
 * The same person as REST gives. GraphQL leaves out the `[bot]` of a login. An account without an ID, such as
 * one that an import made up, is `null`, as a deleted one is.
 */
const author = z
  .looseObject({
    __typename: z.string(),
    login: z.string(),
    avatarUrl: z.string(),
    databaseId: id.nullish(),
  })
  .transform(({ __typename: type, login, avatarUrl, databaseId }) => {
    const isBare = type === BOT && !login.endsWith(BOT_SUFFIX);
    return typeof databaseId === "number"
      ? { id: databaseId, login: isBare ? login + BOT_SUFFIX : login, avatar_url: avatarUrl, type }
      : null;
  })
  .pipe(personFields.nullable())
  .transform((person) => person && toPerson(person))
  .nullable();

const commonSchema = z.looseObject({
  number: itemNumber,
  title,
  url: z.string(),
  createdAt: time,
  updatedAt: time,
  closedAt: time.nullable(),
  author,
  comments: commentPage,
});
const factsOf = (node: z.infer<typeof commonSchema>) => ({
  number: node.number,
  title: node.title,
  /** `null` if the account was deleted. */
  author: node.author,
  openedAt: node.createdAt,
  updatedAt: node.updatedAt,
  closedAt: node.closedAt,
});

const ISSUE_STATES = { OPEN: "open", CLOSED: "closed" } as const;
const PULL_REQUEST_STATES = { ...ISSUE_STATES, MERGED: "merged" } as const;

export const issueSchema = commonSchema
  .extend({ state: z.enum(["OPEN", "CLOSED"]) })
  .transform((node) => ({
    facts: {
      kind: "issue" as const,
      ...factsOf(node),
      state: ISSUE_STATES[node.state],
      isDraft: false,
      mergedAt: null,
      readyAt: null,
    },
    /** Not checked. */
    address: node.url,
    responses: node.comments.nodes,
    nextComments: node.comments.next,
  }));

export const pullRequestSchema = commonSchema
  .extend({
    state: z.enum(["OPEN", "CLOSED", "MERGED"]),
    isDraft: z.boolean(),
    mergedAt: time.nullable(),
    reviews: z.looseObject({ nodes: z.array(review) }),
    timelineItems: z.looseObject({ nodes: z.array(z.looseObject({ createdAt: time })) }),
  })
  .transform((node) => ({
    facts: {
      kind: "pull_request" as const,
      ...factsOf(node),
      state: PULL_REQUEST_STATES[node.state],
      isDraft: node.isDraft,
      mergedAt: node.mergedAt,
      /** When it last left draft. */
      readyAt: node.timelineItems.nodes[0]?.createdAt ?? null,
    },
    /** Not checked. */
    address: node.url,
    responses: [...node.comments.nodes, ...node.reviews.nodes],
    nextComments: node.comments.next,
  }));

/** An item as it was read, before anybody looked for the response of the owner. */
export type ItemNode = Readonly<z.infer<typeof issueSchema> | z.infer<typeof pullRequestSchema>>;
