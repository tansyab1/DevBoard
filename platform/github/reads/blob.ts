import { z } from "zod";
import { MAX_SOURCE_BYTES } from "@/platform/markdown";
import { GatewayError, type GithubGateway } from "../gateway";
import { storable } from "./fields";
import { requestOptions, type ReadOptions } from "./pages";

/** The names that Git gives to files, by SHA-1 or by SHA-256. */
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Removes a mark at the start, which `JSON.parse` refuses. Bytes that are no UTF-8 become U+FFFD. */
const decode = (bytes: Buffer): string => storable(new TextDecoder().decode(bytes));

const isOverLimit = (text: string): boolean => Buffer.byteLength(text) > MAX_SOURCE_BYTES;

/** The answer must be the wanted file as a whole. */
const blobSchema = (sha: string, byteSize: number) =>
  z
    .looseObject({
      sha: z.literal(sha),
      size: z.literal(byteSize),
      encoding: z.literal("base64"),
      content: z.string().transform((content) => Buffer.from(content, "base64")),
    })
    .refine(({ content }) => content.length === byteSize)
    .transform(({ content }) => decode(content));

export type Blob =
  | { readonly isTooLarge: false; readonly text: string }
  /** Over 1 MB (ADR-0006): the file, and then nothing was sent, or its text as it would be stored. */
  | { readonly isTooLarge: true };

/** The text of a file. Its SHA and its size come from the read that found it. */
export async function readBlob(
  gateway: GithubGateway,
  options: ReadOptions & { readonly sha: string; readonly byteSize: number },
): Promise<Blob> {
  const { sha, byteSize } = options;
  if (!SHA.test(sha)) throw new GatewayError("invalid_request");
  if (byteSize > MAX_SOURCE_BYTES) return { isTooLarge: true };
  const { data } = await gateway.rest({
    ...requestOptions(options),
    route: "GET /repos/{owner}/{repo}/git/blobs/{file_sha}",
    parameters: { file_sha: sha },
    schema: blobSchema(sha, byteSize),
  });
  return isOverLimit(data) ? { isTooLarge: true } : { isTooLarge: false, text: data };
}
