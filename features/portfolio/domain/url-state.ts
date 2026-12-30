import type { AppStatus } from "./status";

/** The sorts of R-013. The first one is the default. */
export const SORTS = ["attention", "name", "activity", "release"] as const;
/** The status filter of S2, in the order of the life of an app. */
export const STATUSES = [
  "idea",
  "building",
  "released",
  "maintained",
  "archived",
] as const satisfies readonly AppStatus[];

/** What the address of the overview holds: `?sort=name&status=building&q=cli`. */
export interface UrlState {
  readonly sort: (typeof SORTS)[number];
  readonly status: AppStatus | "all";
  readonly query: string;
}
export const DEFAULT_URL_STATE: UrlState = { sort: "attention", status: "all", query: "" };

/** Longer than any text that finds something. The field takes no more, so every address stays short. */
export const QUERY_MAX_LENGTH = 200;
/** What no field gives back unchanged: control characters, and what was no text in the address. */
const BROKEN = /[\p{Cc}\uFFFD]/u;

/** Anybody can write an address, so a value that is unknown, broken or there twice counts as missing. */
export function parseUrlState(search: string): UrlState {
  const params = new URLSearchParams(search);
  const only = (name: string) => {
    const values = params.getAll(name);
    return values.length === 1 ? values[0] : undefined;
  };
  const [sort, status, query = ""] = [only("sort"), only("status"), only("q")];
  return {
    sort: SORTS.find((each) => each === sort) ?? DEFAULT_URL_STATE.sort,
    status: STATUSES.find((each) => each === status) ?? DEFAULT_URL_STATE.status,
    query: query.length > QUERY_MAX_LENGTH || BROKEN.test(query) ? DEFAULT_URL_STATE.query : query,
  };
}

/**
 * The query part of the address, without defaults. What it does not know, it keeps, but writes it in its own
 * way: "%20" becomes "+".
 */
export function writeUrlState(search: string, { sort, status, query }: UrlState): string {
  const params = new URLSearchParams(search);
  const values = { sort, status, q: query };
  const defaults = {
    sort: DEFAULT_URL_STATE.sort,
    status: DEFAULT_URL_STATE.status,
    q: DEFAULT_URL_STATE.query,
  };
  for (const name of ["sort", "status", "q"] as const) {
    params.delete(name);
    if (values[name] !== defaults[name]) params.append(name, values[name]);
  }
  const text = params.toString();
  return text && `?${text}`;
}
