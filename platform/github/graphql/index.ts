/**
 * What DevBoard reads about issues and pull requests to know who waits for the owner (ADR-0005). Every query
 * goes through the gateway, costs 1 point of the GraphQL limit, and is a fixed text with variables.
 *
 * Sources, read on 2026-12-29:
 * - https://docs.github.com/public/fpt/schema.docs.graphql
 * - https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api
 * - https://docs.github.com/en/rest/issues/issues#list-repository-issues
 */
export { readActivity, readActivityItem } from "./activity";
export { earlierItemsOf, readItemsOfAuthor, type ItemOfAuthor } from "./author";
export type { ActivityItem, ActivityOptions, OwnerAccount } from "./responses";
export { readFirstSync, type FirstSync } from "./first-sync";
