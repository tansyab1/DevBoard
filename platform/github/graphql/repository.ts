import { z } from "zod";
import { GatewayError, type GithubGateway, type GraphqlRequest } from "../gateway";
import type { ReadOptions } from "../reads";
import { id, ownerLogin, repositoryName } from "../reads/fields";
import { requestOptions } from "../reads/pages";

/** What every read of a repository by GraphQL needs. */
export interface RepositoryOptions extends ReadOptions {
  /** GitHub's ID of the app. */
  readonly repositoryId: number;
}

const optionsSchema = z.object({
  repositoryId: id,
  repository: z.object({ owner: ownerLogin, name: repositoryName }),
});

/** Checks what goes into the variables. The error of the schema is dropped, because it can quote them. */
export function requireValid<T>(schema: z.ZodType<T>, values: unknown): T {
  const checked = schema.safeParse(values);
  if (!checked.success) throw new GatewayError("invalid_request");
  return checked.data;
}

const NOT_FOUND = "NOT_FOUND";
const isNotFound = (error: unknown): error is GatewayError =>
  error instanceof GatewayError &&
  error.errorTypes.length > 0 &&
  error.errorTypes.every((type) => type === NOT_FOUND);

/**
 * Sends a query that starts with `repository(owner: $owner, name: $name) { databaseId … }`, and gives that
 * object. The gateway fills the two variables.
 *
 * Fails with `not_found` if GitHub does not find something, and also if another repository has the name now
 * (ADR-0005). An answer with any other error fails with `graphql_errors`, even if it has data too.
 */
export async function queryRepository<T>(
  gateway: GithubGateway,
  options: RepositoryOptions,
  request: Pick<GraphqlRequest, "operation" | "query" | "variables" | "cost"> & {
    /** The fields of the repository, apart from its ID. */
    readonly fields: z.ZodType<T>;
  },
): Promise<T> {
  const { repositoryId } = requireValid(optionsSchema, options);
  const { fields, ...query } = request;
  const identified = z.looseObject({ databaseId: id });
  const schema = z.object({ repository: z.intersection(identified, fields) });
  try {
    const answer = await gateway.graphql({ ...requestOptions(options), ...query, schema });
    if (answer.repository.databaseId === repositoryId) return answer.repository;
  } catch (error) {
    if (!isNotFound(error)) throw error;
    const { status, errorTypes, isAppFailure } = error;
    throw new GatewayError("not_found", { status, errorTypes, isAppFailure });
  }
  throw new GatewayError("not_found");
}

const REPOSITORY_QUERY = `query Repository($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { databaseId }
}`;

/** Fails with `not_found` unless the repository is still there under its name. */
export async function requireRepository(
  gateway: GithubGateway,
  options: RepositoryOptions,
): Promise<void> {
  const request = { operation: "Repository", query: REPOSITORY_QUERY, cost: 1 };
  await queryRepository(gateway, options, { ...request, fields: z.unknown() });
}

const LONGEST_CURSOR = 1_000;
export const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
/** Where the next page starts, or `null` on the last one. To go on without a place would lose items. */
const nextPlace = z.union([
  z.looseObject({ hasNextPage: z.literal(false) }).transform(() => null),
  z
    .looseObject({ hasNextPage: z.literal(true), endCursor: z.string().min(1).max(LONGEST_CURSOR) })
    .transform(({ endCursor }) => endCursor),
]);

export interface Page<T> {
  readonly nodes: readonly T[];
  readonly next: string | null;
}
/** One page of a connection. A node that is `null` fails it: it could be anything. */
export const connectionPage = <T>(node: z.ZodType<T>) =>
  z
    .looseObject({ nodes: z.array(node), pageInfo: nextPlace })
    .transform(({ nodes, pageInfo }): Page<T> => ({ nodes, next: pageInfo }));

/** Gives the pages one after the other. The caller stops when it has enough. */
export async function* pagesOf<T>(
  read: (after: string | null) => Promise<Page<T>>,
  start: string | null = null,
): AsyncGenerator<readonly T[], void, void> {
  const seen = new Set<string | null>();
  let after = start;
  do {
    // Without this, places that lead in a circle would use up the budget.
    if (seen.has(after)) throw new GatewayError("invalid_response");
    seen.add(after);
    const page = await read(after);
    yield page.nodes;
    after = page.next;
  } while (after !== null);
}
