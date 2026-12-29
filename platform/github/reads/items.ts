import { z } from "zod";
import type { GithubGateway, Repository } from "../gateway";
import { id, itemNumber, pageOf, personFields, time, title, toPerson } from "./fields";
import {
  readPages,
  requestOptions,
  type Probed,
  type ProbeOptions,
  type ReadOptions,
} from "./pages";

const ROUTE = "GET /repos/{owner}/{repo}/issues";

/** GitHub calls a pull request an issue too. Only the key `pull_request` tells them apart. */
const itemSchema = (repository: Repository) =>
  z
    .looseObject({
      id,
      number: itemNumber,
      title,
      user: personFields.nullish(),
      state: z.enum(["open", "closed"]),
      draft: z.boolean().default(false),
      pull_request: z.looseObject({ merged_at: time.nullish() }).nullish(),
      created_at: time,
      updated_at: time,
      closed_at: time.nullable(),
      html_url: z.string(),
    })
    .transform((body) => {
      const mergedAt = body.pull_request?.merged_at ?? null;
      return {
        id: body.id,
        number: body.number,
        kind: body.pull_request ? ("pull_request" as const) : ("issue" as const),
        title: body.title,
        /** `null` if the account was deleted. */
        author: body.user ? toPerson(body.user) : null,
        state: mergedAt ? ("merged" as const) : body.state,
        isDraft: body.draft,
        openedAt: body.created_at,
        updatedAt: body.updated_at,
        closedAt: body.closed_at,
        mergedAt,
        url: pageOf(body.html_url, repository, body.pull_request ? "pull" : "issues", body.number),
      };
    });
export type Item = Readonly<z.infer<ReturnType<typeof itemSchema>>>;

export interface ItemFilter {
  readonly state: "open" | "closed" | "all";
  /** The login of the author. GitHub documents `422` for a value that it refuses. */
  readonly creator?: string;
  /** Only items that changed at this time or later. */
  readonly since?: Date;
  /** The oldest items are on the first page. Without it, all pages are read. */
  readonly maxPages?: number;
}

/** GitHub takes whole seconds. The part that is cut off makes the time earlier, so nothing is missed. */
const toSeconds = (date: Date): string => date.toISOString().replace(/\.\d+Z$/, "Z");

/**
 * Issues and pull requests, oldest first. `isComplete` only says that all pages were read: an open item can
 * be missing if another one was closed meanwhile (ADR-0005 reads it by its number).
 */
export async function readItems(
  gateway: GithubGateway,
  options: ReadOptions & ItemFilter,
): Promise<{
  readonly issues: readonly Item[];
  readonly pullRequests: readonly Item[];
  readonly isComplete: boolean;
}> {
  const { state, creator, since, maxPages } = options;
  const parameters = {
    state,
    // New items come last, so they move none to another page.
    sort: "created",
    direction: "asc",
    ...(creator !== undefined && { creator }),
    ...(since && { since: toSeconds(since) }),
  };
  const request = {
    ...requestOptions(options),
    route: ROUTE,
    parameters,
    schema: z.array(itemSchema(options.repository)).transform((items) => ({ items })),
  } as const;
  const { items, isComplete } = await readPages(gateway, request, maxPages);
  return {
    issues: items.filter(({ kind }) => kind === "issue"),
    pullRequests: items.filter(({ kind }) => kind === "pull_request"),
    isComplete,
  };
}

const newestSchema = z
  .array(z.looseObject({ number: itemNumber, updated_at: time }))
  .transform(([item]) => item && { number: item.number, updatedAt: item.updated_at });
export type NewestItem = Readonly<NonNullable<z.infer<typeof newestSchema>>>;

/** The issue or pull request that changed last, in any state, or `null` if there is none (ADR-0005). */
export async function readNewestItem(
  gateway: GithubGateway,
  options: ProbeOptions,
): Promise<Probed<NewestItem | null>> {
  const answer = await gateway.rest({
    ...requestOptions(options),
    route: ROUTE,
    parameters: { state: "all", sort: "updated", direction: "desc", per_page: 1 },
    schema: newestSchema,
    validator: options.validator,
  });
  if (!answer.isChanged) return answer;
  return { isChanged: true, data: answer.data ?? null, validator: answer.validator };
}
