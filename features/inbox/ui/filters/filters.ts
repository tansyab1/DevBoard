import type { components } from "@/platform/http/api-types.gen";

/** What the address of the inbox holds: `?app=<ID>&type=issue&first=true&dismissed=true`. */
export interface InboxFilters {
  /** The ID of an app. */
  readonly app?: string | undefined;
  readonly type?: components["schemas"]["InboxItem"]["kind"] | undefined;
  /** Only first-time contributors. */
  readonly first: boolean;
  /** Dismissed items too. They show, but never count (R-029). */
  readonly dismissed: boolean;
}
export const NO_FILTERS: InboxFilters = { first: false, dismissed: false };

const NAMES = ["app", "type", "first", "dismissed"] as const;
const KINDS = ["issue", "pull_request"] as const;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** Anybody can write an address, so a value that is unknown or there twice counts as missing. */
export function parseFilters(search: string): InboxFilters {
  const params = new URLSearchParams(search);
  const only = (name: (typeof NAMES)[number]) => {
    const values = params.getAll(name);
    return values.length === 1 ? values[0] : undefined;
  };
  const app = only("app");
  const type = KINDS.find((kind) => kind === only("type"));
  return {
    ...(app !== undefined && UUID.test(app) && { app: app.toLowerCase() }),
    ...(type && { type }),
    first: only("first") === "true",
    dismissed: only("dismissed") === "true",
  };
}

/** The query part of the address with these filters. What it does not know, it keeps. */
export function writeFilters(search: string, filters: InboxFilters): string {
  const params = new URLSearchParams(search);
  for (const name of NAMES) {
    params.delete(name);
    if (filters[name]) params.append(name, String(filters[name]));
  }
  const text = params.toString();
  return text && `?${text}`;
}

/** Whether they leave items out. "Show dismissed" only adds some. */
export const isNarrowed = ({ app, type, first }: InboxFilters): boolean =>
  app !== undefined || type !== undefined || first;

/** For the button of the sheet, which holds the switch for dismissed items too. */
export const countFilters = (filters: InboxFilters): number =>
  NAMES.filter((name) => filters[name]).length;
