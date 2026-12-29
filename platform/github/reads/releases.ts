import { z } from "zod";
import { MAX_SOURCE_BYTES } from "@/platform/markdown";
import type { GithubGateway, Repository } from "../gateway";
import { id, pageOf, storable, time, title } from "./fields";
import { readProbe, requestOptions, type Probed, type ProbeOptions } from "./pages";

/** R-021 */
const SHOWN_RELEASES = 10;

const isTooLarge = (notes: string): boolean => Buffer.byteLength(notes) > MAX_SOURCE_BYTES;

const releaseSchema = (repository: Repository) =>
  z
    .looseObject({
      id,
      tag_name: title,
      body: z.string().nullish(),
      draft: z.boolean(),
      prerelease: z.boolean(),
      published_at: time.nullable(),
      html_url: z.string(),
    })
    .transform((body) => {
      // Measured as it is stored.
      const notes = typeof body.body === "string" ? storable(body.body) : null;
      const areNotesTooLarge = notes !== null && isTooLarge(notes);
      return {
        id: body.id,
        tag: body.tag_name,
        /** `null` for a draft, which no caller sees. */
        publishedAt: body.draft ? null : body.published_at,
        isPrerelease: body.prerelease,
        /** Markdown of strangers. */
        notes: areNotesTooLarge ? null : notes,
        areNotesTooLarge,
        url: pageOf(body.html_url, repository, "releases", "tag", body.tag_name),
      };
    });
type Entry = z.infer<ReturnType<typeof releaseSchema>>;
export type Release = Readonly<Entry & { publishedAt: Date }>;

const isPublished = (release: Entry): release is Release => release.publishedAt !== null;
const newestFirst = (first: Release, second: Release): number =>
  second.publishedAt.getTime() - first.publishedAt.getTime();

/**
 * The 10 newest published releases, newest first. A deleted one is no longer among them.
 *
 * Full notes and a thousand files each can be too large for one answer. Then they are read one by one, and
 * without a validator.
 *
 * A release that is published between two of these reads moves the others back, and the last one is read
 * twice. It is given once, so there are only 9: the new one and the tenth are missing. The next sync finds
 * both, because without a validator it reads the list again.
 */
export async function readReleases(
  gateway: GithubGateway,
  options: ProbeOptions,
): Promise<Probed<readonly Release[]>> {
  const request = {
    ...requestOptions(options),
    route: "GET /repos/{owner}/{repo}/releases",
    parameters: { per_page: SHOWN_RELEASES },
    schema: z.array(releaseSchema(options.repository)).transform((items) => ({ items })),
  } as const;
  const answer = await readProbe(gateway, request, SHOWN_RELEASES, options.validator);
  if (!answer.isChanged) return answer;
  const byId = new Map(answer.data.items.map((item) => [item.id, item]));
  const data = [...byId.values()].filter(isPublished).toSorted(newestFirst);
  return { isChanged: true, data, validator: answer.validator };
}
