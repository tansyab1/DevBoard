import {
  GatewayError,
  type Changed,
  type GithubGateway,
  type Repository,
  type RestRequest,
  type Unchanged,
} from "../gateway";
import type { Validator } from "../validators";

/** What every read of a repository needs. */
export interface ReadOptions extends Pick<RestRequest, "purpose" | "mayRetry" | "signal"> {
  readonly repository: Repository;
}
/** For a read that can answer "not changed". Leave the validator out for a full pass. */
export interface ProbeOptions extends ReadOptions {
  readonly validator?: Validator | null | undefined;
}
/** The answer to a probe. Store the validator only together with the data. */
export type Probed<T> = Unchanged | Pick<Changed<T>, "isChanged" | "data" | "validator">;

/** The largest that GitHub gives. */
export const PAGE_SIZE = 100;

/** The parts of the options that belong into a request. The rest could be read as something else. */
export const requestOptions = ({ purpose, mayRetry, signal, repository }: ReadOptions) => ({
  purpose,
  signal,
  repository,
  ...(mayRetry !== undefined && { mayRetry }),
});

interface Page<T> {
  readonly items: readonly T[];
  /** How many there are on all pages, if GitHub says so. */
  readonly total?: number;
}
type PageRequest<T> = RestRequest<Page<T>> & { readonly validator?: undefined };

export interface Pages<T> extends Page<T> {
  /** `false`: GitHub has more. */
  readonly isComplete: boolean;
}

/**
 * Reads the pages behind the first one. A page that fails, fails the read: items on it would look deleted.
 *
 * The list can change between two requests. An item that moves back is then on two pages and is given once,
 * as it was read last. One that moves forward can be missed.
 */
export async function readFollowing<T extends { readonly id: number }>(
  gateway: GithubGateway,
  request: PageRequest<T>,
  first: Changed<Page<T>>,
  maxPages = Infinity,
): Promise<Pages<T>> {
  const byId = new Map(first.data.items.map((item) => [item.id, item]));
  const seen = new Set<string>();
  let answer = first;
  for (let pages = 1; answer.nextPage !== null && pages < maxPages; pages++) {
    const place = JSON.stringify(answer.nextPage);
    // Without this, links that lead in a circle would use up the budget.
    if (seen.has(place)) throw new GatewayError("invalid_response");
    seen.add(place);
    const parameters = { ...request.parameters, ...answer.nextPage };
    answer = await gateway.rest({ ...request, parameters });
    for (const item of answer.data.items) byId.set(item.id, item);
  }
  const { total = 0 } = answer.data;
  const isComplete = answer.nextPage === null && byId.size >= total;
  return { items: [...byId.values()], total, isComplete };
}

export async function readPages<T extends { readonly id: number }>(
  gateway: GithubGateway,
  request: PageRequest<T>,
  maxPages?: number,
): Promise<Pages<T>> {
  return readFollowing(gateway, request, await gateway.rest(request), maxPages);
}
