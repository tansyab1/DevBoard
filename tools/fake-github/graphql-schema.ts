/**
 * The types of GitHub's GraphQL schema that DevBoard's sync needs, and where their values come from.
 *
 * Source, read on 2026-12-24: https://docs.github.com/public/fpt/schema.docs.graphql
 * `graphql.ts` runs the queries and says what is simplified.
 */
import type { Repository, World } from "./app";
import type { Caller } from "./auth";
import { QueryError, type Fragment, type Operation, type Value } from "./graphql-language";
import {
  associationOf,
  commitsOf,
  isOpen,
  isSameLogin,
  itemNodeId,
  labelColor,
  nodeId,
  personOf,
  progressOf,
  releaseAuthor,
  releaseName,
  type Comment,
  type Commit,
  type Content,
  type Contents,
  type File,
  type Item,
  type Milestone,
  type Person,
  type Release,
  type Review,
} from "./contents";
import type { Origins } from "./server";

const LONGEST_TEXT = 512_000;

// --- Input types ---------------------------------------------------------------------------------

const ENUMS: Readonly<Record<string, readonly string[]>> = {
  IssueState: ["OPEN", "CLOSED"],
  PullRequestState: ["OPEN", "CLOSED", "MERGED"],
  PullRequestReviewState: ["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED", "PENDING"],
  MilestoneState: ["OPEN", "CLOSED"],
  OrderDirection: ["ASC", "DESC"],
  IssueOrderField: ["COMMENTS", "CREATED_AT", "UPDATED_AT"],
  MilestoneOrderField: ["CREATED_AT", "DUE_DATE", "NUMBER", "UPDATED_AT"],
  ReleaseOrderField: ["CREATED_AT", "NAME"],
  // The kinds of events that the fake has.
  PullRequestTimelineItemsItemType: ["READY_FOR_REVIEW_EVENT", "CONVERT_TO_DRAFT_EVENT"],
};
const INPUTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  IssueOrder: { field: "IssueOrderField!", direction: "OrderDirection!" },
  MilestoneOrder: { field: "MilestoneOrderField!", direction: "OrderDirection!" },
  ReleaseOrder: { field: "ReleaseOrderField!", direction: "OrderDirection!" },
  IssueFilters: {
    createdBy: "String",
    labels: "[String!]",
    since: "DateTime",
    states: "[IssueState!]",
  },
};
const isTime = (text: string) => !Number.isNaN(Date.parse(text));
const SCALARS: Readonly<Record<string, (value: Value) => boolean>> = {
  Int: ({ kind }) => kind === "int",
  Boolean: ({ kind }) => kind === "boolean",
  String: ({ kind }) => kind === "string",
  ID: ({ kind }) => kind === "string" || kind === "int",
  GitObjectID: (value) => value.kind === "string" && /^[0-9a-f]{40}$/.test(value.value),
  DateTime: (value) => value.kind === "string" && isTime(value.value),
};

export type Variables = ReadonlyMap<string, Value | undefined>;

/** A value of the JSON variables in the form of the parser. */
function fromJson(value: unknown): Value {
  if (typeof value === "string") return { kind: "string", value, isJson: true };
  if (typeof value === "number") return { kind: Number.isInteger(value) ? "int" : "float", value };
  if (typeof value === "boolean") return { kind: "boolean", value };
  if (Array.isArray(value)) return { kind: "list", items: value.map(fromJson) };
  if (typeof value !== "object" || value === null) return { kind: "null" };
  const fields = Object.entries(value).map(([name, item]) => [name, fromJson(item)] as const);
  return { kind: "object", fields: Object.fromEntries(fields) };
}

/** Checks a value against a type and gives it as JavaScript. Throws a text without the place. */
export function coerce(type: string, input: Value | undefined, variables: Variables): unknown {
  const isRequired = type.endsWith("!");
  const kind = isRequired ? type.slice(0, -1) : type;
  const value = input?.kind === "variable" ? variables.get(input.name) : input;
  if (value === undefined || value.kind === "null") {
    if (isRequired) throw new QueryError(`Expected a value of the type ${type}`);
    return value === undefined ? undefined : null;
  }
  if (kind.startsWith("[")) {
    const items = value.kind === "list" ? value.items : [value];
    return items.map((item) => coerce(kind.slice(1, -1), item, variables));
  }
  const values = ENUMS[kind];
  if (values) {
    const isName = value.kind === "enum" || (value.kind === "string" && value.isJson === true);
    if (isName && values.includes(value.value)) return value.value;
  }
  const inputFields = INPUTS[kind];
  if (inputFields && value.kind === "object") {
    const unknown = Object.keys(value.fields).find((name) => !(name in inputFields));
    if (unknown !== undefined) throw new QueryError(`${kind} has no field ${unknown}`);
    return Object.fromEntries(
      Object.entries(inputFields).map(([name, fieldType]) => [
        name,
        coerce(fieldType, value.fields[name], variables),
      ]),
    );
  }
  if (SCALARS[kind]?.(value) && "value" in value) return value.value;
  throw new QueryError(`Expected a value of the type ${type}`);
}

export function readVariables(
  operation: Operation,
  json: Readonly<Record<string, unknown>>,
): Variables {
  const entries = operation.variables.map(({ name, type, fallback }) => {
    const value = json[name] === undefined ? fallback : fromJson(json[name]);
    try {
      coerce(type, value, new Map());
    } catch {
      throw new QueryError(`Variable $${name} of type ${type} was provided invalid value`);
    }
    return [name, value] as const;
  });
  return new Map(entries);
}

// --- Output types --------------------------------------------------------------------------------

export interface Context {
  readonly world: World;
  readonly contents: Contents;
  readonly caller: Caller;
  readonly origins: Origins;
  readonly variables: Variables;
  readonly fragments: ReadonlyMap<string, Fragment>;
  readonly rateLimit: Readonly<Record<string, unknown>>;
}
export type Args = Readonly<Record<string, unknown>>;
export interface Field {
  readonly type: string;
  readonly args: Readonly<Record<string, string>>;
  readonly isConnection: boolean;
  /** One of these permissions, for a private repository. */
  readonly permissions: readonly string[];
  readonly resolve: (source: never, args: Args, context: Context) => unknown;
}
type Resolve<S> = (source: S, args: Args, context: Context) => unknown;
/** A value whose field has an interface or a union as its type. */
export interface Typed {
  readonly typename: string;
  readonly source: unknown;
}
const typed = (typename: string, source: unknown): Typed => ({ typename, source });

const field = <S>(
  type: string,
  resolve: Resolve<S>,
  options: Partial<Pick<Field, "args" | "permissions">> = {},
): Field => ({ type, resolve, args: {}, permissions: [], isConnection: false, ...options });
const text = <S>(resolve: Resolve<S>) => field<S>("String", resolve);

const PAGE_ARGS = { first: "Int", last: "Int", after: "String", before: "String" };
const cursorOf = (index: number) => Buffer.from(`cursor:${index}`).toString("base64url");
const indexOf = (cursor: unknown): number | undefined => {
  if (typeof cursor !== "string") return undefined;
  const index = /^cursor:(\d+)$/.exec(Buffer.from(cursor, "base64url").toString())?.[1];
  if (index !== undefined) return Number(index);
  throw new QueryError(`\`${cursor}\` does not appear to be a valid cursor.`, {
    type: "INVALID_CURSOR_ARGUMENTS",
  });
};

/** A list in pages. A cursor is the place in the list, so an item that moves can come twice. */
const connection = <S>(
  item: string,
  resolve: (source: S, args: Args, context: Context) => readonly unknown[],
  options: Partial<Pick<Field, "args" | "permissions">> = {},
): Field => ({
  ...field(`${item}Connection`, (source: S, args, context) => {
    const all = resolve(source, args, context);
    const start = (indexOf(args.after) ?? -1) + 1;
    const end = Math.min(all.length, indexOf(args.before) ?? all.length);
    const { first, last } = args as { first?: number | null; last?: number | null };
    const stop = Math.min(end, start + (first ?? all.length));
    const from = Math.max(start, stop - (last ?? all.length));
    const edges = all
      .slice(from, stop)
      .map((node, index) => ({ node, cursor: cursorOf(from + index) }));
    return {
      totalCount: all.length,
      edges,
      nodes: edges.map(({ node }) => node),
      pageInfo: {
        hasNextPage: stop < all.length,
        hasPreviousPage: from > 0,
        startCursor: edges[0]?.cursor ?? null,
        endCursor: edges.at(-1)?.cursor ?? null,
      },
    };
  }),
  ...options,
  args: { ...PAGE_ARGS, ...options.args },
  isConnection: true,
});

const plain = (names: Readonly<Record<string, string>>): Record<string, Field> =>
  Object.fromEntries(
    Object.entries(names).map(([name, type]) => [
      name,
      field<Record<string, unknown>>(type, (source) => source[name]),
    ]),
  );
const connectionTypes = (item: string): Record<string, Record<string, Field>> => ({
  [`${item}Connection`]: plain({
    totalCount: "Int",
    pageInfo: "PageInfo",
    nodes: item,
    edges: `${item}Edge`,
  }),
  [`${item}Edge`]: plain({ cursor: "String", node: item }),
});

// --- Schema --------------------------------------------------------------------------------------

/** Things inside a repository know where they are. */
interface In<T> {
  readonly repository: Repository;
  readonly content: Content;
  readonly it: T;
}
const within = <T>({ repository, content }: In<unknown>, it: T): In<T> => ({
  repository,
  content,
  it,
});

/** The fake knows an account that an import made up by its login. On GitHub every login is possible. */
const MANNEQUIN = "mannequin-";
const typedPerson = ({ world }: Context, login: string | null): Typed | null => {
  if (login === null) return null;
  const person = personOf(world, login);
  const type = login.startsWith(MANNEQUIN) ? "Mannequin" : person.type;
  return typed(type, { ...person, login: person.login.replace(/\[bot\]$/, "") });
};
const repositoryUrl = ({ repository }: In<unknown>, { origins, world }: Context) =>
  `${origins.web}/${world.fullName(repository)}`;

function orderBy<T>(items: readonly T[], args: Args, keys: Record<string, (item: T) => number>) {
  const order = args.orderBy as { field: string; direction: string } | null | undefined;
  const key = keys[order?.field ?? "CREATED_AT"];
  const sign = order?.direction === "DESC" ? -1 : 1;
  return key ? items.toSorted((first, second) => sign * (key(first) - key(second))) : items;
}
const ITEM_KEYS = {
  CREATED_AT: ({ createdAt }: Item) => Date.parse(createdAt),
  UPDATED_AT: ({ updatedAt }: Item) => Date.parse(updatedAt),
  COMMENTS: ({ comments }: Item) => comments.length,
};
const isIn = (list: unknown, value: string): boolean =>
  !Array.isArray(list) || list.includes(value);

function itemsOf(place: In<unknown>, kind: Item["kind"], args: Args): readonly In<Item>[] {
  const filter = (args.filterBy ?? {}) as Args;
  const since = Date.parse(String(filter.since));
  const labels = args.labels ?? filter.labels;
  const found = place.content.items.filter(
    (item) =>
      item.kind === kind &&
      isIn(args.states ?? filter.states, item.state.toUpperCase()) &&
      (!Array.isArray(labels) || labels.some((label) => item.labels.includes(String(label)))) &&
      (typeof filter.createdBy !== "string" || isSameLogin(filter.createdBy, item.author)) &&
      !(Date.parse(item.updatedAt) < since),
  );
  return orderBy(found, args, ITEM_KEYS).map((item) => within(place, item));
}

const ITEM_ARGS = { states: "[IssueState!]", labels: "[String!]", orderBy: "IssueOrder" };
const itemFields = (path: string): Record<string, Field> => ({
  id: field<In<Item>>("ID", ({ it }) => itemNodeId(it)),
  number: field<In<Item>>("Int", ({ it }) => it.number),
  title: text<In<Item>>(({ it }) => it.title),
  body: text<In<Item>>(({ it }) => it.body ?? ""),
  url: text<In<Item>>(
    (place, _, context) => `${repositoryUrl(place, context)}/${path}/${place.it.number}`,
  ),
  state: text<In<Item>>(({ it }) => it.state.toUpperCase()),
  closed: field<In<Item>>("Boolean", ({ it }) => !isOpen(it)),
  closedAt: text<In<Item>>(({ it }) => it.closedAt),
  createdAt: text<In<Item>>(({ it }) => it.createdAt),
  updatedAt: text<In<Item>>(({ it }) => it.updatedAt),
  author: field<In<Item>>("Actor", ({ it }, _, context) => typedPerson(context, it.author)),
  authorAssociation: text<In<Item>>(({ repository, content, it }, _, { world }) =>
    associationOf(world, repository, content, it.author),
  ),
  repository: field<In<Item>>("Repository", (place) => within(place, null)),
  milestone: field<In<Item>>("Milestone", (place) => {
    const found = place.content.milestones.find(({ number }) => number === place.it.milestone);
    return found ? within(place, found) : null;
  }),
  labels: connection<In<Item>>("Label", ({ it }) => it.labels),
  comments: connection<In<Item>>("IssueComment", (place) =>
    place.it.comments.map((comment) => within(place, comment)),
  ),
});
const commentFields = (type: string): Record<string, Field> => ({
  id: field<In<Comment>>("ID", ({ it }) => nodeId(type, it.id)),
  databaseId: field<In<Comment>>("Int", ({ it }) => it.id),
  fullDatabaseId: text<In<Comment>>(({ it }) => String(it.id)),
  body: text<In<Comment>>(({ it }) => it.body),
  createdAt: text<In<Comment>>(({ it }) => it.at),
  updatedAt: text<In<Comment>>(({ it }) => it.at),
  author: field<In<Comment>>("Actor", ({ it }, _, context) => typedPerson(context, it.author)),
  authorAssociation: text<In<Comment>>(({ repository, content, it }, _, { world }) =>
    associationOf(world, repository, content, it.author),
  ),
});
const actorFields: Record<string, Field> = {
  id: field<Person>("ID", ({ type, id }) => nodeId(type, id)),
  databaseId: field<Person>("Int", ({ id }) => id),
  login: text<Person>(({ login }) => login),
  avatarUrl: text<Person>(({ id }) => `https://avatars.githubusercontent.com/u/${id}?v=4`),
  url: text<Person>(({ login, type }, _, { origins }) =>
    [origins.web, ...(type === "Bot" ? ["apps"] : []), login].join("/"),
  ),
};
const eventFields: Record<string, Field> = {
  id: field<{ id: string }>("ID", ({ id }) => id),
  createdAt: text<{ at: string }>(({ at }) => at),
};
const CONTENTS = { permissions: ["contents"] };

/** `HEAD`, a branch, or a hash; with `:path`, a file. */
function objectOf(place: In<unknown>, { expression, oid }: Args): Typed | null {
  const wanted = typeof expression === "string" ? expression : oid;
  const [revision = "", path] = typeof wanted === "string" ? wanted.split(/:(.*)/s) : [];
  const commits = commitsOf(place.repository, place.content);
  const isHead = ["HEAD", place.repository.defaultBranch].includes(revision);
  const commit = isHead ? commits[0] : commits.find((item) => item.oid === revision);
  const { files } = place.content;
  const file = files.find((item) =>
    path === undefined ? item.sha === revision : item.path === path,
  );
  if (path === undefined) {
    if (commit) return typed("Commit", within(place, commit));
    return file ? typed("Blob", within(place, file)) : null;
  }
  if (commit && files.some((item) => item.path.startsWith(`${path}/`))) {
    throw new QueryError(`The fake GitHub has no Tree for ${path}`);
  }
  return commit && file ? typed("Blob", within(place, file)) : null;
}

const newestFirst = (releases: readonly Release[]) =>
  releases
    .filter(({ draft }) => !draft)
    .toSorted((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt));

function findRepository({ world, contents, caller }: Context, owner: string, name: string) {
  const found = world.findRepository(owner, name)?.repository;
  if (found && world.canSee(caller, found)) {
    return { repository: found, content: contents.of(found), it: null };
  }
  throw new QueryError(`Could not resolve to a Repository with the name '${owner}/${name}'.`, {
    type: "NOT_FOUND",
  });
}

function findNode(context: Context, id: string): Typed {
  const [type = "", number] = Buffer.from(id, "base64url").toString().split(":");
  for (const repository of context.world.state().repositories) {
    if (!context.world.canSee(context.caller, repository)) continue;
    const place = { repository, content: context.contents.of(repository), it: null };
    if (type === "Repository" && String(repository.id) === number) return typed(type, place);
    const item = place.content.items.find((entry) => itemNodeId(entry) === id);
    if (item) return typed(type, within(place, item));
  }
  throw new QueryError(`Could not resolve to a node with the global id of '${id}'.`, {
    type: "NOT_FOUND",
  });
}

export const TYPES: Readonly<Record<string, Readonly<Record<string, Field>>>> = {
  Query: {
    repository: field(
      "Repository",
      (_, { owner, name }, context) => findRepository(context, String(owner), String(name)),
      { args: { owner: "String!", name: "String!", followRenames: "Boolean" } },
    ),
    node: field("Node", (_, { id }, context) => findNode(context, String(id)), {
      args: { id: "ID!" },
    }),
    nodes: field(
      "Node",
      (_, { ids }, context) => (ids as readonly string[]).map((id) => findNode(context, id)),
      { args: { ids: "[ID!]!" } },
    ),
    rateLimit: field("RateLimit", (_, _args, { rateLimit }) => rateLimit),
    viewer: field("User", (_, _args, { world, caller }) =>
      caller.type === "user"
        ? world.account(caller.accountId)
        : { id: 1, login: "fake-devboard[bot]", name: null, type: "Bot" },
    ),
  },
  RateLimit: plain({
    cost: "Int",
    limit: "Int",
    nodeCount: "Int",
    remaining: "Int",
    resetAt: "String",
    used: "Int",
  }),
  Repository: {
    id: field<In<null>>("ID", ({ repository }) => nodeId("Repository", repository.id)),
    databaseId: field<In<null>>("Int", ({ repository }) => repository.id),
    name: text<In<null>>(({ repository }) => repository.name),
    nameWithOwner: text<In<null>>(({ repository }, _, { world }) => world.fullName(repository)),
    owner: field<In<null>>("RepositoryOwner", ({ repository }, _, { world }) => {
      const account = world.account(repository.ownerId);
      return typed(account.type, account);
    }),
    description: text<In<null>>(({ repository }) => repository.description),
    homepageUrl: text<In<null>>(({ repository }) => repository.homepage),
    url: text<In<null>>((place, _, context) => repositoryUrl(place, context)),
    isPrivate: field<In<null>>("Boolean", ({ repository }) => repository.private),
    isFork: field<In<null>>("Boolean", ({ repository }) => repository.fork),
    isArchived: field<In<null>>("Boolean", ({ repository }) => repository.archived),
    visibility: text<In<null>>(({ repository }) => (repository.private ? "PRIVATE" : "PUBLIC")),
    stargazerCount: field<In<null>>("Int", ({ repository }) => repository.stars),
    forkCount: field<In<null>>("Int", ({ repository }) => repository.forks),
    createdAt: text<In<null>>(({ repository }) => repository.createdAt),
    updatedAt: text<In<null>>(({ repository }) => repository.updatedAt),
    pushedAt: text<In<null>>(({ repository }) => repository.pushedAt),
    defaultBranchRef: field<In<null>>(
      "Ref",
      (place) => (place.content.commits === 0 ? null : place),
      CONTENTS,
    ),
    object: field<In<null>>("GitObject", (place, args) => objectOf(place, args), {
      ...CONTENTS,
      args: { expression: "String", oid: "GitObjectID" },
    }),
    issue: field<In<null>>(
      "Issue",
      (place, { number }) => {
        const found = itemsOf(place, "issue", {}).find(({ it }) => it.number === number);
        if (found) return found;
        throw new QueryError(
          `Could not resolve to an Issue with the number of ${String(number)}.`,
          {
            type: "NOT_FOUND",
          },
        );
      },
      { args: { number: "Int!" }, permissions: ["issues"] },
    ),
    pullRequest: field<In<null>>(
      "PullRequest",
      (place, { number }) => {
        const found = itemsOf(place, "pull", {}).find(({ it }) => it.number === number);
        if (found) return found;
        throw new QueryError(
          `Could not resolve to a PullRequest with the number of ${String(number)}.`,
          { type: "NOT_FOUND" },
        );
      },
      { args: { number: "Int!" }, permissions: ["pull_requests"] },
    ),
    issues: connection<In<null>>("Issue", (place, args) => itemsOf(place, "issue", args), {
      args: { ...ITEM_ARGS, filterBy: "IssueFilters" },
      permissions: ["issues"],
    }),
    pullRequests: connection<In<null>>(
      "PullRequest",
      (place, args) => itemsOf(place, "pull", args),
      {
        args: { ...ITEM_ARGS, states: "[PullRequestState!]" },
        permissions: ["pull_requests"],
      },
    ),
    milestones: connection<In<null>>(
      "Milestone",
      (place, args) => {
        const found = place.content.milestones.filter(({ state }) =>
          isIn(args.states, state.toUpperCase()),
        );
        return orderBy(found, args, {
          CREATED_AT: ({ createdAt }) => Date.parse(createdAt),
          UPDATED_AT: ({ updatedAt }) => Date.parse(updatedAt),
          NUMBER: ({ number }) => number,
          DUE_DATE: ({ dueOn }) => (dueOn === null ? Number.MAX_SAFE_INTEGER : Date.parse(dueOn)),
        }).map((milestone) => within(place, milestone));
      },
      {
        args: { states: "[MilestoneState!]", orderBy: "MilestoneOrder" },
        permissions: ["issues", "pull_requests"],
      },
    ),
    releases: connection<In<null>>(
      "Release",
      (place, args) => {
        const newest = newestFirst(place.content.releases);
        const isByName = (args.orderBy as { field: string } | undefined)?.field === "NAME";
        if (isByName) throw new QueryError("The fake GitHub does not sort releases by name");
        return (
          args.orderBy
            ? orderBy(newest, args, {
                CREATED_AT: ({ createdAt }) => Date.parse(createdAt),
              })
            : newest
        ).map((release) => within(place, release));
      },
      { ...CONTENTS, args: { orderBy: "ReleaseOrder" } },
    ),
    latestRelease: field<In<null>>(
      "Release",
      (place) => {
        const latest = newestFirst(place.content.releases).find(({ prerelease }) => !prerelease);
        return latest ? within(place, latest) : null;
      },
      CONTENTS,
    ),
  },
  Ref: {
    id: field<In<null>>("ID", ({ repository }) => nodeId("Ref", repository.id)),
    name: text<In<null>>(({ repository }) => repository.defaultBranch),
    prefix: text(() => "refs/heads/"),
    target: field<In<null>>("GitObject", (place) => objectOf(place, { expression: "HEAD" })),
  },
  Commit: {
    id: field<In<Commit>>("ID", ({ it }) => Buffer.from(`Commit:${it.oid}`).toString("base64url")),
    oid: text<In<Commit>>(({ it }) => it.oid),
    committedDate: text<In<Commit>>(({ it }) => it.at),
    authoredDate: text<In<Commit>>(({ it }) => it.at),
    message: text<In<Commit>>(({ it }) => it.message),
    messageHeadline: text<In<Commit>>(({ it }) => it.message),
    url: text<In<Commit>>(
      (place, _, context) => `${repositoryUrl(place, context)}/commit/${place.it.oid}`,
    ),
    history: connection<In<Commit>>("Commit", (place) => {
      const all = commitsOf(place.repository, place.content);
      const start = all.findIndex(({ oid }) => oid === place.it.oid);
      return all.slice(start).map((commit) => within(place, commit));
    }),
    file: field<In<Commit>>(
      "TreeEntry",
      (place, { path }) =>
        objectOf(place, { expression: `${place.it.oid}:${String(path)}` })?.source,
      { args: { path: "String!" } },
    ),
  },
  TreeEntry: {
    // GitHub documents only `Int`. This is the number that Git writes as `100644`.
    mode: field<In<File>>("Int", ({ it }) => it.mode),
    object: field<In<File>>("GitObject", (place) => typed("Blob", place)),
  },
  Blob: {
    id: field<In<File>>("ID", ({ it }) => Buffer.from(`Blob:${it.sha}`).toString("base64url")),
    oid: text<In<File>>(({ it }) => it.sha),
    byteSize: field<In<File>>("Int", ({ it }) => it.size),
    // As Git decides it.
    isBinary: field<In<File>>("Boolean", ({ content, it }) =>
      content.blobs.get(it.sha)?.subarray(0, 8_000).includes(0),
    ),
    isTruncated: field<In<File>>("Boolean", ({ it }) => it.size > LONGEST_TEXT),
    text: text<In<File>>(({ content, it }) =>
      content.blobs.get(it.sha)?.subarray(0, LONGEST_TEXT).toString(),
    ),
  },
  Issue: {
    ...itemFields("issues"),
    databaseId: field<In<Item>>("Int", ({ it }) => it.id),
    fullDatabaseId: text<In<Item>>(({ it }) => String(it.id)),
    stateReason: text<In<Item>>(({ it }) => (isOpen(it) ? null : "COMPLETED")),
  },
  PullRequest: {
    ...itemFields("pull"),
    databaseId: field<In<Item>>("Int", ({ it }) => it.pullId),
    fullDatabaseId: text<In<Item>>(({ it }) => String(it.pullId)),
    isDraft: field<In<Item>>("Boolean", ({ it }) => it.draft),
    merged: field<In<Item>>("Boolean", ({ it }) => it.state === "merged"),
    mergedAt: text<In<Item>>(({ it }) => (it.state === "merged" ? it.closedAt : null)),
    reviews: connection<In<Item>>(
      "PullRequestReview",
      (place, { author, states }) =>
        place.it.reviews
          .filter(
            (review) =>
              (typeof author !== "string" || isSameLogin(author, review.author)) &&
              isIn(states, review.state),
          )
          .map((review) => within(place, review)),
      { args: { author: "String", states: "[PullRequestReviewState!]" } },
    ),
    timelineItems: connection<In<Item>>(
      "PullRequestTimelineItems",
      ({ it }, { itemTypes }) =>
        it.draftChanges
          .map(({ at, draft }, index) => ({
            at,
            id: nodeId("Event", it.id * 100 + index),
            kind: draft ? "CONVERT_TO_DRAFT_EVENT" : "READY_FOR_REVIEW_EVENT",
          }))
          .filter(({ kind }) => isIn(itemTypes, kind))
          .map((event) =>
            typed(
              event.kind === "READY_FOR_REVIEW_EVENT"
                ? "ReadyForReviewEvent"
                : "ConvertToDraftEvent",
              event,
            ),
          ),
      { args: { itemTypes: "[PullRequestTimelineItemsItemType!]" } },
    ),
  },
  IssueComment: commentFields("IssueComment"),
  PullRequestReviewComment: commentFields("PullRequestReviewComment"),
  PullRequestReview: {
    ...commentFields("PullRequestReview"),
    state: text<In<Review>>(({ it }) => it.state),
    submittedAt: text<In<Review>>(({ it }) => it.at),
    comments: connection<In<Review>>("PullRequestReviewComment", (place) =>
      place.it.comments.map((comment) => within(place, comment)),
    ),
  },
  Label: {
    id: field<string>("ID", (name) => Buffer.from(`Label:${name}`).toString("base64url")),
    name: text<string>((name) => name),
    color: text<string>((name) => labelColor(name)),
  },
  Milestone: {
    id: field<In<Milestone>>("ID", ({ it }) => nodeId("Milestone", it.id)),
    number: field<In<Milestone>>("Int", ({ it }) => it.number),
    title: text<In<Milestone>>(({ it }) => it.title),
    description: text<In<Milestone>>(({ it }) => it.description),
    state: text<In<Milestone>>(({ it }) => it.state.toUpperCase()),
    dueOn: text<In<Milestone>>(({ it }) => it.dueOn),
    createdAt: text<In<Milestone>>(({ it }) => it.createdAt),
    updatedAt: text<In<Milestone>>(({ it }) => it.updatedAt),
    closedAt: text<In<Milestone>>(({ it }) => it.closedAt),
    url: text<In<Milestone>>(
      (place, _, context) => `${repositoryUrl(place, context)}/milestone/${place.it.number}`,
    ),
    openIssueCount: field<In<Milestone>>("Int", ({ content, it }) => progressOf(content, it).open),
    closedIssueCount: field<In<Milestone>>(
      "Int",
      ({ content, it }) => progressOf(content, it).closed,
    ),
    progressPercentage: field<In<Milestone>>("Float", ({ content, it }) => {
      const { open, closed } = progressOf(content, it);
      return open + closed === 0 ? 0 : (100 * closed) / (open + closed);
    }),
  },
  Release: {
    id: field<In<Release>>("ID", ({ it }) => nodeId("Release", it.id)),
    databaseId: field<In<Release>>("Int", ({ it }) => it.id),
    tagName: text<In<Release>>(({ it }) => it.tag),
    name: text<In<Release>>(({ it }) => releaseName(it)),
    description: text<In<Release>>(({ it }) => it.body),
    isDraft: field<In<Release>>("Boolean", ({ it }) => it.draft),
    isPrerelease: field<In<Release>>("Boolean", ({ it }) => it.prerelease),
    createdAt: text<In<Release>>(({ it }) => it.createdAt),
    publishedAt: text<In<Release>>(({ it }) => it.createdAt),
    url: text<In<Release>>(
      (place, _, context) =>
        `${repositoryUrl(place, context)}/releases/tag/${encodeURIComponent(place.it.tag)}`,
    ),
    author: field<In<Release>>("User", ({ repository, it }, _, { world }) => {
      const login = releaseAuthor(world, repository, it);
      return login === null ? null : personOf(world, login);
    }),
  },
  User: {
    ...actorFields,
    name: text<Person>(({ name }) => name),
    repositories: connection<Person>("Repository", ({ id }, _, { world, contents, caller }) => {
      const all =
        caller.type === "installation"
          ? world.reachable(caller)
          : world.state().repositories.filter((item) => world.canSee(caller, item));
      return all
        .filter(({ ownerId }) => caller.type === "installation" || ownerId === id)
        .map((repository) => ({ repository, content: contents.of(repository), it: null }));
    }),
  },
  Bot: actorFields,
  Mannequin: actorFields,
  Organization: { ...actorFields, name: text<Person>(({ name }) => name) },
  ReadyForReviewEvent: eventFields,
  ConvertToDraftEvent: eventFields,
  PageInfo: plain({
    endCursor: "String",
    startCursor: "String",
    hasNextPage: "Boolean",
    hasPreviousPage: "Boolean",
  }),
  ...Object.fromEntries(
    [
      "Commit",
      "Issue",
      "IssueComment",
      "Label",
      "Milestone",
      "PullRequest",
      "PullRequestReview",
      "PullRequestReviewComment",
      "PullRequestTimelineItems",
      "Release",
      "Repository",
    ].flatMap((item) => Object.entries(connectionTypes(item))),
  ),
};

/** Interfaces and unions: the types behind them, and the fields that all of these have. */
export const ABSTRACT: Readonly<
  Record<string, { types: readonly string[]; fields: readonly string[] }>
> = {
  Actor: {
    types: ["User", "Bot", "Organization", "Mannequin"],
    fields: ["login", "avatarUrl", "url"],
  },
  RepositoryOwner: {
    types: ["User", "Organization"],
    fields: ["id", "login", "avatarUrl", "url"],
  },
  GitObject: { types: ["Commit", "Blob"], fields: ["id", "oid"] },
  Node: { types: ["Issue", "PullRequest", "Repository"], fields: ["id"] },
  PullRequestTimelineItems: { types: ["ReadyForReviewEvent", "ConvertToDraftEvent"], fields: [] },
};
