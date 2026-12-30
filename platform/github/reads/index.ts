/**
 * What DevBoard reads by REST (ADR-0005). Each read sends its requests through the gateway, checks the
 * answer, and gives only the fields that DevBoard uses. All of them fail as `gateway.rest` does.
 *
 * Sources, read on 2026-12-29 for the API version 2026-03-10:
 * - https://docs.github.com/en/rest/repos/repos#get-a-repository
 * - https://docs.github.com/en/rest/apps/installations#list-repositories-accessible-to-the-app-installation
 * - https://docs.github.com/en/rest/issues/issues#list-repository-issues
 * - https://docs.github.com/en/rest/releases/releases#list-releases
 * - https://docs.github.com/en/rest/issues/milestones#list-milestones
 * - https://docs.github.com/en/rest/git/blobs#get-a-blob
 * - https://docs.github.com/en/rest/repos/repos#list-repository-contributors
 */
export { readBlob, type Blob } from "./blob";
export { readContributors, type Contributor } from "./contributors";
export type { Person } from "./fields";
export { readItems, readNewestItem, type Item, type ItemFilter, type NewestItem } from "./items";
export { readMilestones, type Milestone } from "./milestones";
export type { Probed, ProbeOptions, ReadOptions } from "./pages";
export { readReleases, type Release } from "./releases";
export { readInstallationRepositories, readRepository, type RepositoryFacts } from "./repository";
