/**
 * The content of the repositories, and how it changes: issues, pull requests, comments, reviews,
 * releases, milestones, files, commits, contributors. `repos.ts` and `graphql.ts` show it.
 *
 * Every change on an item moves its `updated_at`, also a review. ADR-0005 expects that of GitHub,
 * but the pages that were read do not say it, so T-136 compares it.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

import type { Repository, World } from "./app";
import { command } from "./failures";
import type { Now } from "./limits";

const FIRST_ITEM_ID = 5_000_000;
const PERSON_IDS = { first: 10_000_000, range: 2_000_000_000 };
const DAY = 86_400_000;

// --- Data ----------------------------------------------------------------------------------------

const timestamp = z.iso.datetime();
/** A login, or `null` for an account that was deleted. A login that ends in `[bot]` is an App. */
const person = z.string().min(1).nullable();
/** An ID, or `owner/name`. */
export const repositoryRef = z.union([z.int(), z.string()]);
export type RepositoryRef = z.infer<typeof repositoryRef>;

const REVIEW_STATES = ["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED"] as const;
const commentSchema = z.strictObject({
  author: person,
  body: z.string().default("A comment"),
  /** Without it, the time of the clock. */
  at: timestamp.optional(),
});
const reviewSchema = commentSchema.extend({
  body: z.string().default(""),
  state: z.enum(REVIEW_STATES).default("COMMENTED"),
  comments: z.array(commentSchema).default([]),
});
const itemSchema = z.strictObject({
  number: z.int().positive().optional(),
  kind: z.enum(["issue", "pull"]).default("issue"),
  title: z.string(),
  body: z.string().nullable().default(null),
  author: person.default("demo-contributor"),
  state: z.enum(["open", "closed", "merged"]).default("open"),
  draft: z.boolean().default(false),
  createdAt: timestamp.optional(),
  updatedAt: timestamp.optional(),
  closedAt: timestamp.optional(),
  labels: z.array(z.string()).default([]),
  milestone: z.int().positive().nullable().default(null),
  comments: z.array(commentSchema).default([]),
  reviews: z.array(reviewSchema).default([]),
  /** When a pull request became ready, or a draft again. */
  draftChanges: z.array(z.strictObject({ at: timestamp, draft: z.boolean() })).default([]),
});
const itemChangeSchema = z.strictObject({
  repository: repositoryRef,
  /** An item with this number is changed; without a number, or with a new one, it is added. */
  number: z.int().positive().optional(),
  kind: z.enum(["issue", "pull"]).optional(),
  title: z.string().optional(),
  body: z.string().nullable().optional(),
  author: person.optional(),
  state: z.enum(["open", "closed", "merged"]).optional(),
  draft: z.boolean().optional(),
  createdAt: timestamp.optional(),
  updatedAt: timestamp.optional(),
  labels: z.array(z.string()).optional(),
  milestone: z.int().positive().nullable().optional(),
});
const releaseSchema = z.strictObject({
  tag: z.string().min(1),
  name: z.string().nullable().optional(),
  body: z.string().nullable().default(null),
  draft: z.boolean().default(false),
  prerelease: z.boolean().default(false),
  /** Without it, the owner of the repository. */
  author: person.optional(),
  createdAt: timestamp.optional(),
});
const milestoneSchema = z.strictObject({
  number: z.int().positive().optional(),
  title: z.string(),
  description: z.string().nullable().default(null),
  state: z.enum(["open", "closed"]).default("open"),
  dueOn: timestamp.nullable().default(null),
  createdAt: timestamp.optional(),
  updatedAt: timestamp.optional(),
  closedAt: timestamp.nullable().default(null),
});
const contributorSchema = z.strictObject({
  login: z.string().min(1),
  contributions: z.int().positive(),
});
/** The parts that are named replace the old ones; the others stay. */
export const contentSchema = z.strictObject({
  repository: repositoryRef,
  items: z.array(itemSchema).optional(),
  releases: z.array(releaseSchema).optional(),
  milestones: z.array(milestoneSchema).optional(),
  contributors: z.array(contributorSchema).optional(),
  /** Paths and texts on the default branch. */
  files: z.record(z.string().min(1), z.string()).optional(),
  /** Symbolic links beside `files`, and where each leads to. */
  links: z.record(z.string().min(1), z.string().min(1)).default({}),
  /** The number of commits on the default branch. With 0 the repository is empty. */
  commits: z.int().nonnegative().optional(),
});
const pushSchema = z.strictObject({
  repository: repositoryRef,
  /** `null` removes a file. */
  files: z.record(z.string().min(1), z.string().nullable()).default({}),
  at: timestamp.optional(),
});
const onItem = { repository: repositoryRef, number: z.int().positive() };

export interface Comment {
  readonly id: number;
  readonly author: string | null;
  readonly body: string;
  readonly at: string;
}
export interface Review extends Comment {
  readonly state: (typeof REVIEW_STATES)[number];
  readonly comments: readonly Comment[];
}
type ItemInput = z.infer<typeof itemSchema>;
export type Item = Omit<ItemInput, "number" | "comments" | "reviews" | "closedAt"> & {
  /** The ID as an issue. A pull request has a second one. */
  readonly id: number;
  readonly pullId: number;
  readonly number: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly closedAt: string | null;
  readonly comments: readonly Comment[];
  readonly reviews: readonly Review[];
};
export type Release = z.infer<typeof releaseSchema> & {
  readonly id: number;
  readonly createdAt: string;
};
export type Milestone = z.infer<typeof milestoneSchema> & {
  readonly id: number;
  readonly number: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};
export interface File {
  readonly path: string;
  readonly sha: string;
  readonly size: number;
  /** As Git has it. */
  readonly mode: number;
}
export interface Content {
  readonly items: readonly Item[];
  readonly releases: readonly Release[];
  readonly milestones: readonly Milestone[];
  readonly contributors: readonly z.infer<typeof contributorSchema>[];
  readonly files: readonly File[];
  /** Every version of every file, because a client may ask for one that a push just replaced. */
  readonly blobs: ReadonlyMap<string, Buffer>;
  readonly commits: number;
}

const REGULAR_FILE = 0o100644;
const LINK = 0o120000;
const EMPTY: Content = {
  items: [],
  releases: [],
  milestones: [],
  contributors: [],
  files: [],
  blobs: new Map(),
  commits: 0,
};

export const hashOf = (...parts: readonly (string | Buffer)[]): string => {
  const hash = createHash("sha1");
  for (const part of parts) hash.update(part);
  return hash.digest("hex");
};
/** The name that Git gives to a file: https://git-scm.com/book/en/v2/Git-Internals-Git-Objects */
const blobHash = (bytes: Buffer): string => hashOf(`blob ${bytes.length}\0`, bytes);

/** GitHub writes times without milliseconds. */
const timeText = (at: number): string => new Date(at).toISOString().replace(/\.\d+Z$/, "Z");
const byTime = (first: string, second: string) => Date.parse(first) - Date.parse(second);
const latest = (times: readonly string[]): string => times.toSorted(byTime).at(-1) ?? "";
export const isSameLogin = (first: string | null, second: string | null): boolean =>
  first?.toLowerCase() === second?.toLowerCase();
export const isOpen = ({ state }: Item): boolean => state === "open";

/** The object without the fields that are `undefined`. */
const defined = <T extends object>(object: T) =>
  Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };

/** The content of all repositories. A change replaces objects and edits none. */
export class Contents {
  readonly #now: Now;
  readonly #world: World;
  #byRepository: ReadonlyMap<number, Content> = new Map();
  #lastId = FIRST_ITEM_ID;

  constructor(now: Now, world: World) {
    this.#now = now;
    this.#world = world;
  }

  /** Empties all repositories. IDs start again, so a scenario has the same ones in every run. */
  clear(): void {
    this.#byRepository = new Map();
    this.#lastId = FIRST_ITEM_ID;
  }

  of({ id }: Repository): Content {
    return this.#byRepository.get(id) ?? EMPTY;
  }

  /** The repository that a test names. */
  repository(ref: RepositoryRef): Repository {
    const [owner = "", name = ""] = String(ref).split("/");
    const found =
      typeof ref === "number"
        ? this.#world.repository(ref)
        : this.#world.findRepository(owner, name)?.repository;
    if (!found) throw new Error(`The fake GitHub has no repository ${ref}`);
    return found;
  }

  #time = (at?: string): string => at ?? timeText(this.#now());
  #id = (): number => ++this.#lastId;

  #store(repository: Repository, content: Content): void {
    this.#byRepository = new Map(this.#byRepository).set(repository.id, content);
  }

  /** `open_issues_count` counts pull requests too, and a change of it is no update of the rest. */
  #storeItems(repository: Repository, items: readonly Item[]): void {
    if (new Set(items.map(({ number }) => number)).size < items.length) {
      throw new Error("Two items have the same number");
    }
    this.#store(repository, { ...this.of(repository), items });
    this.#world.updateRepository({
      id: repository.id,
      openIssues: items.filter(isOpen).length,
      updatedAt: repository.updatedAt,
    });
  }

  // --- Building ----------------------------------------------------------------------------------

  #newComment = ({ author, body, at }: z.infer<typeof commentSchema>): Comment => ({
    id: this.#id(),
    author,
    body,
    at: this.#time(at),
  });

  #newReview = (review: z.infer<typeof reviewSchema>): Review => ({
    ...this.#newComment(review),
    state: review.state,
    comments: review.comments.map((comment) =>
      this.#newComment({ ...comment, at: comment.at ?? review.at }),
    ),
  });

  #newItem(input: ItemInput, number: number): Item {
    const { closedAt, comments, reviews, ...rest } = input;
    if (rest.kind === "issue" && (rest.state === "merged" || rest.draft || reviews.length > 0)) {
      throw new Error("Only a pull request can be merged, a draft or reviewed");
    }
    const createdAt = this.#time(input.createdAt);
    const newComments = comments.map((item) =>
      this.#newComment({ ...item, at: item.at ?? createdAt }),
    );
    const newReviews = reviews.map((item) =>
      this.#newReview({ ...item, at: item.at ?? createdAt }),
    );
    const closed = input.state === "open" ? null : (closedAt ?? createdAt);
    const times = [createdAt, ...[...newComments, ...newReviews].map(({ at }) => at)];
    return {
      ...rest,
      id: this.#id(),
      pullId: this.#id(),
      number,
      createdAt,
      closedAt: closed,
      updatedAt: input.updatedAt ?? latest([...times, ...(closed === null ? [] : [closed])]),
      comments: newComments,
      reviews: newReviews,
    };
  }

  /** Gives the free numbers from `first` on to the entries without one. */
  #numbered<T extends { number?: number | undefined }>(entries: readonly T[], first = 1) {
    let last = first - 1;
    return entries.map((entry) => {
      const number = entry.number ?? last + 1;
      last = Math.max(last, number);
      return { entry, number };
    });
  }

  #files(old: Content, change: Readonly<Record<string, string | null>>, mode = REGULAR_FILE) {
    const blobs = new Map(old.blobs);
    const files = new Map(old.files.map((file) => [file.path, file]));
    for (const [path, text] of Object.entries(change)) {
      files.delete(path);
      if (text === null) continue;
      const bytes = Buffer.from(text);
      const sha = blobHash(bytes);
      blobs.set(sha, bytes);
      files.set(path, { path, sha, size: bytes.length, mode });
    }
    return { blobs, files: [...files.values()] };
  }

  // --- Changes -----------------------------------------------------------------------------------

  put({ repository: ref, ...parts }: z.infer<typeof contentSchema>): void {
    const repository = this.repository(ref);
    const old = this.of(repository);
    this.#store(repository, {
      ...old,
      ...defined({ contributors: parts.contributors, commits: parts.commits }),
      // Git stores a link as a file whose text is the place that it leads to.
      ...(parts.files &&
        this.#files(
          { ...old, ...this.#files({ ...old, files: [] }, parts.files) },
          parts.links,
          LINK,
        )),
      ...(parts.releases && {
        releases: parts.releases.map((release) => ({
          ...release,
          id: this.#id(),
          createdAt: release.createdAt ?? repository.createdAt,
        })),
      }),
      ...(parts.milestones && {
        milestones: this.#numbered(parts.milestones).map(({ entry, number }) => {
          const createdAt = entry.createdAt ?? repository.createdAt;
          const updatedAt = entry.updatedAt ?? entry.closedAt ?? createdAt;
          return { ...entry, id: this.#id(), number, createdAt, updatedAt };
        }),
      }),
    });
    if (parts.items) {
      const items = this.#numbered(parts.items).map(({ entry, number }) =>
        this.#newItem(entry, number),
      );
      this.#storeItems(repository, items);
    }
  }

  /** Adds an item, or changes one as somebody does on GitHub: with a new time. */
  putItem({ repository: ref, number, ...change }: z.infer<typeof itemChangeSchema>): Item {
    const repository = this.repository(ref);
    const { items } = this.of(repository);
    const old = items.find((item) => item.number === number);
    if (!old) {
      const next = number ?? Math.max(0, ...items.map((item) => item.number)) + 1;
      const added = this.#newItem(itemSchema.parse(defined(change)), next);
      this.#storeItems(repository, [...items, added]);
      return added;
    }
    const now = this.#time();
    const state = change.state ?? old.state;
    const isDraft = change.draft ?? old.draft;
    const changed: Item = {
      ...old,
      ...defined(change),
      updatedAt: change.updatedAt ?? now,
      closedAt: state === "open" ? null : (old.closedAt ?? now),
      draftChanges:
        isDraft === old.draft
          ? old.draftChanges
          : [...old.draftChanges, { at: now, draft: isDraft }],
    };
    this.#storeItems(
      repository,
      items.map((item) => (item === old ? changed : item)),
    );
    return changed;
  }

  #changeItem(ref: RepositoryRef, number: number, change: (item: Item) => Partial<Item>): void {
    const repository = this.repository(ref);
    const { items } = this.of(repository);
    const old = items.find((item) => item.number === number);
    if (!old) throw new Error(`The fake GitHub has no item ${number} in ${ref}`);
    const changed = { ...old, ...change(old) };
    this.#storeItems(
      repository,
      items.map((item) => (item === old ? changed : item)),
    );
  }

  addComment(ref: RepositoryRef, number: number, input: z.infer<typeof commentSchema>): void {
    this.#changeItem(ref, number, ({ comments, updatedAt }) => {
      const comment = this.#newComment(input);
      return { comments: [...comments, comment], updatedAt: latest([updatedAt, comment.at]) };
    });
  }

  addReview(ref: RepositoryRef, number: number, input: z.infer<typeof reviewSchema>): void {
    this.#changeItem(ref, number, ({ kind, reviews, updatedAt }) => {
      if (kind !== "pull") throw new Error(`Item ${number} is not a pull request`);
      const review = this.#newReview(input);
      return { reviews: [...reviews, review], updatedAt: latest([updatedAt, review.at]) };
    });
  }

  /** One commit on the default branch. */
  push({ repository: ref, files, at }: z.infer<typeof pushSchema>): void {
    const repository = this.repository(ref);
    const old = this.of(repository);
    this.#store(repository, { ...old, ...this.#files(old, files), commits: old.commits + 1 });
    this.#world.updateRepository({ id: repository.id, pushedAt: this.#time(at) });
  }
}

// --- What both APIs show -------------------------------------------------------------------------

export const nodeId = (type: string, id: number): string =>
  Buffer.from(`${type}:${id}`).toString("base64url");
export const itemNodeId = ({ kind, id, pullId }: Item): string =>
  kind === "pull" ? nodeId("PullRequest", pullId) : nodeId("Issue", id);

export interface Person {
  readonly id: number;
  readonly login: string;
  readonly name: string | null;
  readonly type: string;
}

/** An account of the world, or one that exists only by its login. Its ID comes from the login. */
export function personOf(world: World, login: string): Person {
  const known = world.state().accounts.find((account) => isSameLogin(account.login, login));
  if (known) return known;
  const id =
    PERSON_IDS.first + (parseInt(hashOf(login.toLowerCase()).slice(0, 8), 16) % PERSON_IDS.range);
  return { id, login, name: null, type: login.endsWith("[bot]") ? "Bot" : "User" };
}

export function associationOf(
  world: World,
  repository: Repository,
  { contributors }: Content,
  login: string | null,
): "OWNER" | "CONTRIBUTOR" | "NONE" {
  if (isSameLogin(login, world.account(repository.ownerId).login)) return "OWNER";
  return contributors.some((entry) => isSameLogin(entry.login, login)) ? "CONTRIBUTOR" : "NONE";
}

export const progressOf = ({ items }: Content, { number }: Milestone) => {
  const own = items.filter(({ milestone }) => milestone === number);
  const open = own.filter(isOpen).length;
  return { open, closed: own.length - open };
};

export interface Commit {
  readonly oid: string;
  readonly at: string;
  readonly message: string;
}

/** The commits of the default branch, newest first, one a day. The fake keeps no history of files. */
export const commitsOf = (repository: Repository, { commits }: Content): readonly Commit[] =>
  Array.from({ length: commits }, (_, age) => ({
    oid: hashOf(`commit ${repository.id} ${commits - age}`),
    at: age === 0 ? repository.pushedAt : timeText(Date.parse(repository.pushedAt) - age * DAY),
    message: `Commit ${commits - age}`,
  }));

/** GitHub's colours are free; one from the name is the same in every run. */
export const labelColor = (name: string): string => hashOf(name).slice(0, 6);

/** Without a name of its own, a release has the name of its tag. */
export const releaseName = ({ name, tag }: Release): string | null =>
  name === undefined ? tag : name;
export const releaseAuthor = (world: World, repository: Repository, { author }: Release) =>
  author === undefined ? world.account(repository.ownerId).login : author;

// --- Control -------------------------------------------------------------------------------------

export const contentControl = (contents: () => Contents) => ({
  /** Replaces the named parts of a repository. */
  putContent: command(contentSchema, (data) => contents().put(data)),
  putItem: command(itemChangeSchema, (data) => contents().putItem(data)),
  addComment: command(commentSchema.extend(onItem), ({ repository, number, ...comment }) =>
    contents().addComment(repository, number, comment),
  ),
  addReview: command(reviewSchema.extend(onItem), ({ repository, number, ...review }) =>
    contents().addReview(repository, number, review),
  ),
  push: command(pushSchema, (data) => contents().push(data)),
  files: command(z.strictObject({ repository: repositoryRef }), ({ repository }) =>
    contents()
      .of(contents().repository(repository))
      .files.map(({ path, sha, size }) => ({ path, sha, size })),
  ),
});
