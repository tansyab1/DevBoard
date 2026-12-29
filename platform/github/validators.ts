import type { httpValidators } from "@/platform/db/schema";

/** What GitHub needs to answer `304`: a row of `http_validators` without its key. */
export type Validator = Readonly<Pick<typeof httpValidators.$inferSelect, "etag" | "lastModified">>;

/** The header that asks GitHub to send the data only if it has changed. */
export function conditionalHeaders({ etag, lastModified }: Validator): Record<string, string> {
  // GitHub ignores the date when it gets both.
  if (etag !== null) return { "if-none-match": etag };
  if (lastModified !== null) return { "if-modified-since": lastModified.toUTCString() };
  return {};
}

/** The validator of an answer. Both fields are `null` if GitHub sent none. */
export function readValidator(headers: Headers): Validator {
  const modified = Date.parse(headers.get("last-modified") ?? "");
  return {
    etag: headers.get("etag"),
    lastModified: Number.isNaN(modified) ? null : new Date(modified),
  };
}
