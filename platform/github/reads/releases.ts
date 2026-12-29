import { z } from "zod";
import { MAX_SOURCE_BYTES } from "@/platform/markdown";
import type { GithubGateway } from "../gateway";
import { id, page, storable, time, title } from "./fields";
import { requestOptions, type Probed, type ProbeOptions } from "./pages";

/** R-021 */
const SHOWN_RELEASES = 10;

const isTooLarge = (notes: string): boolean => Buffer.byteLength(notes) > MAX_SOURCE_BYTES;

const releaseSchema = z
  .looseObject({
    id,
    tag_name: title,
    body: z.string().nullish(),
    draft: z.boolean(),
    prerelease: z.boolean(),
    published_at: time.nullable(),
    html_url: page,
  })
  .transform((body) => {
    const notes = body.body ?? null;
    const areNotesTooLarge = notes !== null && isTooLarge(notes);
    return {
      id: body.id,
      tag: body.tag_name,
      /** `null` for a draft, which no caller sees. */
      publishedAt: body.draft ? null : body.published_at,
      isPrerelease: body.prerelease,
      /** Markdown of strangers. */
      notes: notes === null || areNotesTooLarge ? null : storable(notes),
      areNotesTooLarge,
      /** `null` if it is no address of GitHub. */
      url: body.html_url,
    };
  });
type Entry = z.infer<typeof releaseSchema>;
export type Release = Readonly<Entry & { publishedAt: Date }>;

const isPublished = (release: Entry): release is Release => release.publishedAt !== null;
const listSchema = z
  .array(releaseSchema)
  .transform((releases) =>
    releases
      .filter(isPublished)
      .toSorted((first, second) => second.publishedAt.getTime() - first.publishedAt.getTime()),
  );

/** The 10 newest published releases, newest first. A deleted one is no longer among them. */
export async function readReleases(
  gateway: GithubGateway,
  options: ProbeOptions,
): Promise<Probed<readonly Release[]>> {
  const answer = await gateway.rest({
    ...requestOptions(options),
    route: "GET /repos/{owner}/{repo}/releases",
    parameters: { per_page: SHOWN_RELEASES },
    schema: listSchema,
    validator: options.validator,
  });
  if (!answer.isChanged) return answer;
  return { isChanged: true, data: answer.data, validator: answer.validator };
}
