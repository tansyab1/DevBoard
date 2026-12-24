import "server-only";

interface Meta {
  /** The time of the database, read with the data. Never the clock of this process. */
  readonly serverTime: Date;
}
interface PageMeta extends Meta {
  readonly nextCursor: string | null;
  /** Number of matching items in all pages. */
  readonly total: number;
}

/** A success with `{ data, meta }`. */
export function success(
  data: unknown,
  { serverTime, ...page }: Meta | PageMeta,
  init: { readonly status?: 200 | 202; readonly headers?: HeadersInit } = {},
): Response {
  return Response.json({ data, meta: { serverTime: serverTime.toISOString(), ...page } }, init);
}

/** 204, for an action that has nothing to tell. */
export const noContent = (headers?: HeadersInit): Response =>
  new Response(null, { status: 204, headers });
