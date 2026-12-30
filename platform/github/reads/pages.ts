import { OutboundError } from "@/platform/http/outbound";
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
/**
 * A page that is too large for one answer is read again in this many parts: 100 items, then 10, then 1.
 *
 * An answer may have 10 MB. GitHub refuses a body of more than 65,536 characters, and one character has up
 * to 4 bytes, or 6 as an escape such as `\u0001`. So ten bodies have at most 3.9 MB, and there is room for the
 * rest of the items. No page of GitHub's documentation gives the limit of a body or its unit, so ten that
 * are still too large are read one by one.
 */
const PARTS = 10;
/** 50,000 items. A list that goes on longer is not believed. */
export const MOST_PAGES = 500;

/** The parts of the options that belong into a request. The rest could be read as something else. */
export const requestOptions = ({ purpose, mayRetry, signal, repository }: ReadOptions) => ({
  purpose,
  signal,
  repository,
  ...(mayRetry !== undefined && { mayRetry }),
});

export const NO_VALIDATOR: Validator = { etag: null, lastModified: null };

/** What one answer lists. */
interface Page<T> {
  readonly items: readonly T[];
  /** How many there are on all pages, if GitHub says so. */
  readonly total?: number;
}
type PageRequest<T> = RestRequest<Page<T>> & { readonly validator?: undefined };
/** Where a page starts. An empty one is the start of the list. */
type Place = Readonly<Record<string, string>>;

/** The items of one page, also if they came in parts. */
interface Range<T> {
  readonly items: readonly T[];
  /** What each answer said about the number of all items. */
  readonly totals: readonly number[];
  readonly nextPage: Place | null;
}

export interface Pages<T> {
  readonly items: readonly T[];
  /**
   * Whether all pages were read, and each of them said that there are exactly as many items as were found.
   * Only the list of repositories gives such a number. For the others it means no more than "all pages
   * read": an item that was closed meanwhile can have moved another one to a page that was read before.
   *
   * It cannot notice that one item left and another came between two answers, because the number stays the
   * same. So nobody may delete anything only because it is missing from a complete list.
   */
  readonly isComplete: boolean;
}

/** The gateway has one code for all answers that it cannot use. The cause tells this one apart. */
const isTooLarge = (error: unknown): boolean =>
  error instanceof GatewayError &&
  error.cause instanceof OutboundError &&
  error.cause.code === "too_large";

/** A cursor names an item, so it fits every size. The number of a page does not. */
const withPage = (place: Place, change: (page: number) => number): Place =>
  place.page === undefined ? place : { ...place, page: String(change(Number(place.page))) };

const toRange = <T>({ data, nextPage }: Changed<Page<T>>): Range<T> => ({
  items: data.items,
  totals: data.total === undefined ? [] : [data.total],
  nextPage,
});

/** `ask`, or the same range in smaller pages if its answer is too large. No other failure leads there. */
async function orInParts<T, A>(
  gateway: GithubGateway,
  request: PageRequest<T>,
  size: number,
  ask: () => Promise<A>,
  inParts: (range: Range<T>) => A,
  place: Place = {},
): Promise<A> {
  try {
    return await ask();
  } catch (error) {
    if (!isTooLarge(error) || size === 1) throw error;
  }
  let found: Range<T> = {
    items: [],
    totals: [],
    nextPage: withPage(place, (page) => (page - 1) * PARTS + 1),
  };
  for (let part = 0; part < PARTS && found.nextPage !== null; part++) {
    const { items, totals, nextPage } = await readRange(
      gateway,
      request,
      size / PARTS,
      found.nextPage,
    );
    found = { items: [...found.items, ...items], totals: [...found.totals, ...totals], nextPage };
  }
  const nextPage = found.nextPage && withPage(found.nextPage, (page) => (page - 1) / PARTS + 1);
  return inParts({ ...found, nextPage });
}

function readRange<T>(
  gateway: GithubGateway,
  request: PageRequest<T>,
  size: number,
  place: Place,
): Promise<Range<T>> {
  const parameters = { ...request.parameters, per_page: size, ...place };
  const ask = async () => toRange(await gateway.rest({ ...request, parameters }));
  return orInParts(gateway, request, size, ask, (range) => range, place);
}

/** The first page of a list, if it has changed. In parts it has no validator, because each has its own. */
export async function readProbe<T>(
  gateway: GithubGateway,
  request: PageRequest<T>,
  size: number,
  validator: ProbeOptions["validator"],
): Promise<Probed<Range<T>>> {
  const ask = async (): Promise<Probed<Range<T>>> => {
    const answer = await gateway.rest({ ...request, validator });
    return answer.isChanged ? { ...answer, data: toRange(answer) } : answer;
  };
  const inParts = (data: Range<T>) => ({ isChanged: true, data, validator: NO_VALIDATOR }) as const;
  return orInParts(gateway, request, size, ask, inParts);
}

/**
 * Reads the pages behind the first one. A page that fails, fails the read: items on it would look deleted.
 *
 * The list can change between two requests. An item that moves back is then on two pages and is given once,
 * as it was read last. One that moves forward can be missed.
 *
 * `maxPages` ends the read early, and then it is not complete. Without it, a list without an end fails.
 */
export async function readFollowing<T extends { readonly id: number }>(
  gateway: GithubGateway,
  request: PageRequest<T>,
  first: Range<T>,
  maxPages?: number,
): Promise<Pages<T>> {
  const byId = new Map(first.items.map((item) => [item.id, item]));
  const totals = [...first.totals];
  const seen = new Set<string>();
  let { nextPage } = first;
  for (let pages = 1; nextPage !== null && pages !== maxPages; pages++) {
    const place = JSON.stringify(nextPage);
    // Links that lead in a circle would use up the budget.
    if (seen.has(place) || pages === MOST_PAGES) throw new GatewayError("invalid_response");
    seen.add(place);
    const range = await readRange(gateway, request, PAGE_SIZE, nextPage);
    for (const item of range.items) byId.set(item.id, item);
    totals.push(...range.totals);
    ({ nextPage } = range);
  }
  const isComplete = nextPage === null && totals.every((total) => total === byId.size);
  return { items: [...byId.values()], isComplete };
}

/** All pages of a list, with 100 items each. */
export async function readPages<T extends { readonly id: number }>(
  gateway: GithubGateway,
  request: PageRequest<T>,
  maxPages?: number,
): Promise<Pages<T>> {
  const first = await readRange(gateway, request, PAGE_SIZE, {});
  return readFollowing(gateway, request, first, maxPages);
}
