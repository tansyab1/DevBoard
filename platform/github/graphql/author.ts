import { GatewayError, type GithubGateway } from "../gateway";
import { readItems, type Item, type ReadOptions } from "../reads";
import { personFields } from "../reads/fields";
import { requireValid } from "./repository";

export type ItemOfAuthor = Pick<Item, "kind" | "number" | "openedAt"> & {
  readonly isMerged: boolean;
};

/** GitHub's answer to a login that it does not search for. */
const REFUSED = 422;

/**
 * The oldest items of one author in the repository, 100 at most, in every state. ADR-0005 wants the REST
 * list for that: GraphQL can filter issues by their author, but not pull requests.
 *
 * `null`: GitHub refused the search, so nothing is known. An empty list means that there are none.
 */
export async function readItemsOfAuthor(
  gateway: GithubGateway,
  options: ReadOptions & {
    /** As in `Person`, for a bot with `[bot]`. */
    readonly author: string;
  },
): Promise<readonly ItemOfAuthor[] | null> {
  const creator = requireValid(personFields.shape.login, options.author);
  try {
    const read = await readItems(gateway, { ...options, state: "all", creator, maxPages: 1 });
    return [...read.issues, ...read.pullRequests].map(({ kind, number, openedAt, mergedAt }) => ({
      kind,
      number,
      openedAt,
      isMerged: mergedAt !== null,
    }));
  } catch (error) {
    if (error instanceof GatewayError && error.status === REFUSED) return null;
    throw error;
  }
}

/**
 * The items that the author opened before this one, for the rule about first-time contributors (R-027).
 * `null` stays `null`: unknown. The number decides only between equal times, because an issue that moved
 * here has kept its time and got a new number.
 */
export function earlierItemsOf(
  items: readonly ItemOfAuthor[] | null,
  { openedAt, number }: Pick<ItemOfAuthor, "openedAt" | "number">,
): readonly Pick<ItemOfAuthor, "kind" | "isMerged">[] | null {
  if (items === null) return null;
  const isEarlier = (item: ItemOfAuthor): boolean => {
    const difference = item.openedAt.getTime() - openedAt.getTime();
    return difference === 0 ? item.number < number : difference < 0;
  };
  return items.filter(isEarlier).map(({ kind, isMerged }) => ({ kind, isMerged }));
}
