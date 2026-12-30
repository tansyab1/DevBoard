import { z } from "zod";
import { GatewayError, type GithubGateway, type GraphqlRequest } from "../gateway";
import type { ReadOptions } from "../reads";
import { count, id, ownerLogin, repositoryName, time } from "../reads/fields";
import { MOST_PAGES, requestOptions } from "../reads/pages";
import { anotherRepository } from "../reads/repository";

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
  // Keeps only the ID. An answer that is kept as it came would clash with the fields that were checked.
  const identified = z.object({ databaseId: id });
  const schema = z.object({ repository: z.intersection(identified, fields) });
  try {
    const answer = await gateway.graphql({ ...requestOptions(options), ...query, schema });
    if (answer.repository.databaseId === repositoryId) return answer.repository;
  } catch (error) {
    if (!isNotFound(error)) throw error;
    const { status, errorTypes, isAppFailure } = error;
    throw new GatewayError("not_found", { status, errorTypes, isAppFailure });
  }
  throw anotherRepository(options.purpose);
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

/** Gives the pages one after the other. The caller stops when it has enough. A list without an end fails. */
export async function* pagesOf<T>(
  read: (after: string | null) => Promise<Page<T>>,
  start: string | null = null,
  mostPages = MOST_PAGES,
): AsyncGenerator<readonly T[], void, void> {
  const seen = new Set<string | null>();
  let after = start;
  do {
    // Without this, places that lead in a circle would use up the budget.
    if (seen.has(after) || seen.size === mostPages) throw new GatewayError("invalid_response");
    seen.add(after);
    const page = await read(after);
    yield page.nodes;
    after = page.next;
  } while (after !== null);
}

/**
 * The only files that DevBoard reads (ADR-0005). They are part of a query, so no other text may get in here.
 */
export const KNOWN_PATHS = [
  ".devboard.yml",
  "ROADMAP.md",
  "docs/roadmap.md",
  "docs/product/roadmap.md",
  "docs/product/prd.md",
  "docs/ux/user-journeys.md",
  "docs/design/ux-spec.md",
  "workflow/state.json",
  "package.json",
  "pyproject.toml",
] as const;
export type KnownPath = (typeof KNOWN_PATHS)[number];

const alias = (index: number): string => `file${index}`;
const FILES_FIELDS = KNOWN_PATHS.map(
  (path, index) =>
    `${alias(index)}: file(path: "${path}") { mode object { __typename ... on Blob { oid byteSize isBinary } } }`,
).join("\n          ");
/** GitHub counts 2 connections here, so it costs 1 point. A connection needs `first`, also for its count. */
export const DEFAULT_BRANCH_FIELDS = `pushedAt
    openIssues: issues(states: [OPEN], first: 1) { totalCount }
    defaultBranchRef {
      target {
        __typename
        ... on Commit {
          oid
          committedDate
          history(first: 1) { totalCount }
          ${FILES_FIELDS}
        }
      }
    }`;
const DEFAULT_BRANCH_QUERY = `query DefaultBranch($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    databaseId
    ${DEFAULT_BRANCH_FIELDS}
  }
}`;

/** The names that Git gives to its objects, by SHA-1 or by SHA-256. */
const sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const total = z.looseObject({ totalCount: count }).transform(({ totalCount }) => totalCount);

/** The bits of a mode of Git that name the kind of a file, and those of a regular one. */
const KIND = 0o170000;
const REGULAR = 0o100000;
/**
 * A folder and a submodule are no files. GitHub does not have the object of a submodule.
 *
 * `mode` is documented only as `Int`. Git's `120000` for a link can come as the number that it means, 40960,
 * or as 120,000. Neither has the bits of a regular file, and both forms of `100644` and `100755` have them.
 */
const file = z
  .looseObject({
    mode: count,
    object: z
      .union([
        z.looseObject({
          __typename: z.literal("Blob"),
          oid: sha,
          byteSize: count,
          isBinary: z.boolean().nullable(),
        }),
        z.looseObject({ __typename: z.string().regex(/^(?!Blob$)/) }).transform(() => null),
      ])
      .nullable(),
  })
  .transform(({ mode, object }) =>
    object === null
      ? null
      : {
          sha: object.oid,
          byteSize: object.byteSize,
          /**
           * `false` for a symbolic link, whose text is the path that it leads to, and for a binary file. A file
           * of which GitHub cannot tell counts as text.
           */
          isText: (mode & KIND) === REGULAR && object.isBinary !== true,
        },
  )
  .nullable();
export type KnownFile = Readonly<NonNullable<z.infer<typeof file>>>;

const branch = z.looseObject({
  target: z
    .object({ __typename: z.literal("Commit"), oid: sha, committedDate: time, history: total })
    .and(z.object(Object.fromEntries(KNOWN_PATHS.map((_, index) => [alias(index), file])))),
});
export const defaultBranchFields = z
  .object({ pushedAt: time.nullable(), openIssues: total, defaultBranchRef: branch.nullable() })
  .transform((body) => {
    const commit = body.defaultBranchRef?.target;
    const files = KNOWN_PATHS.map((path, index) => [path, commit?.[alias(index)] ?? null]);
    return {
      /** `null` if the repository is empty. */
      lastCommit: commit ? { sha: commit.oid, at: commit.committedDate } : null,
      commits: commit ? commit.history : 0,
      /** Without pull requests. */
      openIssues: body.openIssues,
      /**
       * To any branch, or `null` if nobody has pushed. If the probe saw a later push, this read is behind it
       * (ADR-0005). The commit does not show that, because the push can have been to another branch.
       */
      pushedAt: body.pushedAt,
      /** `null` if there is no file at the path. The schema has checked each one. */
      files: Object.fromEntries(files) as Readonly<Record<KnownPath, KnownFile | null>>,
    };
  });
export type DefaultBranch = Readonly<z.infer<typeof defaultBranchFields>>;

/** Without what else the answer has. */
export const pickDefaultBranch = (body: DefaultBranch): DefaultBranch => {
  const { lastCommit, commits, openIssues, pushedAt, files } = body;
  return { lastCommit, commits, openIssues, pushedAt, files };
};

/**
 * What a push can change, and the number of open issues, in one request. No file is downloaded: `readBlob()`
 * does that with the ID and the size, and refuses one over 1 MB.
 */
export async function readDefaultBranch(
  gateway: GithubGateway,
  options: RepositoryOptions,
): Promise<DefaultBranch> {
  const body = await queryRepository(gateway, options, {
    operation: "DefaultBranch",
    query: DEFAULT_BRANCH_QUERY,
    cost: 1,
    fields: defaultBranchFields,
  });
  return pickDefaultBranch(body);
}
