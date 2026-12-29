import { z } from "zod";
import { GatewayError, type GithubGateway, type RestRequest } from "../gateway";
import { count, id, ownerLogin, repositoryName, text, time, webAddress } from "./fields";
import { PAGE_SIZE, readPages, requestOptions, type Probed, type ProbeOptions } from "./pages";

const MOST_TOPICS = 100;
/** GitHub found a licence text, but does not know which one it is. */
const UNKNOWN_LICENCE = "NOASSERTION";

/**
 * Only these fields are kept, so `temp_clone_token` is dropped (ADR-0006). `open_issues_count` is left out
 * on purpose: it counts pull requests too (ADR-0005).
 */
const repositorySchema = z
  .looseObject({
    id,
    name: repositoryName,
    owner: z.looseObject({ login: ownerLogin }),
    private: z.boolean(),
    archived: z.boolean(),
    description: text.nullable(),
    topics: z.array(text).max(MOST_TOPICS).default([]),
    license: z.looseObject({ spdx_id: text.nullable() }).nullable(),
    homepage: webAddress,
    stargazers_count: count,
    forks_count: count,
    pushed_at: time.nullable(),
  })
  .transform((body) => ({
    id: body.id,
    /** The names of now, also after a rename or a transfer. */
    owner: body.owner.login,
    name: body.name,
    isPrivate: body.private,
    isArchived: body.archived,
    description: body.description,
    topics: body.topics,
    /** The short name of SPDX, such as `MIT`. */
    licence: body.license?.spdx_id === UNKNOWN_LICENCE ? null : (body.license?.spdx_id ?? null),
    homepageUrl: body.homepage,
    stars: body.stargazers_count,
    forks: body.forks_count,
    pushedAt: body.pushed_at,
  }));
export type RepositoryFacts = Readonly<z.infer<typeof repositorySchema>>;

/**
 * The facts about a repository. GitHub leads an old name to the new one, so the names can differ from those
 * that were asked for.
 *
 * Fails with `not_found` if the repository is gone, and also if another one has its name now. Both mean
 * that what the other reads of this sync gave must be discarded, and that `installation-reconcile` looks for
 * the repository (ADR-0005). A `304` says nothing about the ID, but neither can the answer have changed.
 */
export async function readRepository(
  gateway: GithubGateway,
  options: ProbeOptions & {
    /** GitHub's ID of the app. */
    readonly repositoryId: number;
  },
): Promise<Probed<RepositoryFacts>> {
  const answer = await gateway.rest({
    ...requestOptions(options),
    route: "GET /repos/{owner}/{repo}",
    schema: repositorySchema,
    validator: options.validator,
  });
  if (!answer.isChanged) return answer;
  const { data, validator } = answer;
  if (data.id !== options.repositoryId) throw new GatewayError("not_found");
  return { isChanged: true, data, validator };
}

const listSchema = z
  .looseObject({ total_count: count, repositories: z.array(repositorySchema) })
  .transform((body) => ({ items: body.repositories, total: body.total_count }));

/**
 * Every repository that the owner granted. No `appId` is known here, so a failure is never one of an app.
 *
 * `isComplete` is `false` if GitHub counts more than it listed, for example because the grant changed during
 * the read. A repository that is missing from such a list may still be granted.
 */
export async function readInstallationRepositories(
  gateway: GithubGateway,
  options: Pick<RestRequest, "purpose" | "mayRetry" | "signal">,
): Promise<{ readonly repositories: readonly RepositoryFacts[]; readonly isComplete: boolean }> {
  const { purpose, mayRetry = true, signal } = options;
  const { items, isComplete } = await readPages(gateway, {
    purpose,
    mayRetry,
    signal,
    route: "GET /installation/repositories",
    parameters: { per_page: PAGE_SIZE },
    schema: listSchema,
  });
  return { repositories: items, isComplete };
}
