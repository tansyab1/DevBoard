import { z } from "zod";
import type { GithubGateway } from "../gateway";
import { noContentSchema } from "../schemas";
import { count, personFields, toPerson, type Person } from "./fields";
import { PAGE_SIZE, readPages, requestOptions, type ReadOptions } from "./pages";

/** R-024: above that, the tab shows "500+". */
const MOST_PAGES = 5;

export interface Contributor extends Person {
  readonly contributions: number;
}

const contributorSchema = personFields
  .extend({ contributions: count })
  .transform((body): Contributor => ({
    ...toPerson(body),
    contributions: body.contributions,
  }));
/** An empty repository has an answer without a body. */
const listSchema = z.union([
  noContentSchema.transform(() => ({ items: [] })),
  z.array(contributorSchema).transform((items) => ({ items })),
]);

/**
 * The contributors with a GitHub account, the most active first. `isComplete` is `false` if there are more
 * than 5 pages.
 *
 * GitHub links only the first 500 addresses of authors to accounts, and its list can be some hours old.
 */
export async function readContributors(
  gateway: GithubGateway,
  options: ReadOptions,
): Promise<{ readonly contributors: readonly Contributor[]; readonly isComplete: boolean }> {
  const request = {
    ...requestOptions(options),
    route: "GET /repos/{owner}/{repo}/contributors",
    parameters: { per_page: PAGE_SIZE },
    schema: listSchema,
  } as const;
  const { items, isComplete } = await readPages(gateway, request, MOST_PAGES);
  return { contributors: items, isComplete };
}
