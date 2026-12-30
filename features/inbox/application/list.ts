import "server-only";
import { z } from "zod";
import { allowedAvatar } from "@/lib/github-addresses";
import type { components } from "@/platform/http/api-types.gen";
import { isOverThreshold } from "../domain/waiting";

type InboxItem = components["schemas"]["InboxItem"];

/** The last millisecond of the year 9999. The database does not read later times as they are written here. */
const LATEST_TIME = 253_402_300_799_999;
/**
 * The last item of a page. An item keeps its place while others arrive, are dismissed or are answered, so no
 * other item is lost or comes twice. Only a pull request that leaves draft again moves: to the end, because it
 * waits since then. The times are those of GitHub, in whole seconds: a cursor holds no microseconds.
 */
const position = z.tuple([z.int().min(0).max(LATEST_TIME), z.uuid()]);

const LONGEST_CURSOR = 512;

export interface InboxPosition {
  readonly since: Date;
  readonly id: string;
}

/** Reads `meta.nextCursor` of an earlier answer. */
export const inboxCursor = z
  .string()
  .max(LONGEST_CURSOR)
  .transform((text, context): InboxPosition => {
    const read = position.safeParse(parsed(Buffer.from(text, "base64url").toString()));
    if (read.success) return { since: new Date(read.data[0]), id: read.data[1] };
    context.addIssue({ code: "custom" });
    return z.NEVER;
  });

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const cursorAfter = ({ waitingSince, id }: StoredInboxItem): string =>
  Buffer.from(JSON.stringify([waitingSince.getTime(), id])).toString("base64url");

/** The filters combine. */
export interface InboxFilters {
  /** The ID of an app. Another text is the ID of no app. */
  readonly app?: string | undefined;
  readonly type?: InboxItem["kind"] | undefined;
  /** Only first-time contributors. */
  readonly first: boolean;
  /** Dismissed items too. */
  readonly dismissed: boolean;
}

export interface InboxQuery extends InboxFilters {
  readonly limit: number;
  readonly cursor?: InboxPosition | undefined;
}

/** One item as it is stored. */
export interface StoredInboxItem extends Omit<InboxItem, "waitingSince" | "isOverThreshold"> {
  readonly waitingSince: Date;
}

export interface StoredInbox {
  /** The time of the database. Every wait counts to it. */
  readonly serverTime: Date;
  /** Of all pages. */
  readonly total: number;
  /** Longest waiting first, and one more than the limit if there is a next page. */
  readonly items: readonly StoredInboxItem[];
}

export type ReadInbox = (query: InboxQuery) => Promise<StoredInbox>;

/** One page of what waits for the owner in all visible apps (R-027, R-028). */
export async function listInbox(
  query: InboxQuery,
  readInbox: ReadInbox,
): Promise<{
  items: InboxItem[];
  meta: { serverTime: Date; nextCursor: string | null; total: number };
}> {
  const { serverTime, total, items } = await readInbox(query);
  const page = items.slice(0, query.limit);
  const last = items.length > query.limit ? page.at(-1) : undefined;
  return {
    items: page.map(({ waitingSince, author, ...item }) => ({
      ...item,
      author: author && {
        login: author.login,
        avatarUrl: author.avatarUrl === null ? null : allowedAvatar(author.avatarUrl),
      },
      waitingSince: waitingSince.toISOString(),
      isOverThreshold: isOverThreshold({ kind: item.kind, waitingSince }, serverTime),
    })),
    meta: { serverTime, nextCursor: last ? cursorAfter(last) : null, total },
  };
}
