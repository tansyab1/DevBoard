/**
 * What the App sees: its installation, installation tokens, accounts and repositories.
 *
 * Sources, read on 2026-12-24:
 * - https://docs.github.com/en/rest/apps/apps and https://docs.github.com/en/rest/apps/installations
 * - https://docs.github.com/en/rest/repos/repos#get-a-repository
 * - https://docs.github.com/en/rest/users/users#get-the-authenticated-user
 * - https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api
 * - https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url
 * - field names: https://github.com/github/rest-api-description, version 2026-03-10
 *
 * Not documented, so T-136 compares it: the order of lists, the texts of errors, the parameter
 * `setup_action`, and the address in the `location` of a renamed repository. Left out: optional
 * fields of repositories that DevBoard does not need, for example `parent` and `temp_clone_token`.
 */
import { z } from "zod";

import { redirect, type Auth, type Caller, type InstallationCaller } from "./auth";
import { problem, type Answer, type Now } from "./limits";
import type { Call, Origins, Route } from "./server";

const DEFAULT_PAGE = 30;
const LARGEST_PAGE = 100;
const MOST_TOKEN_REPOSITORIES = 500;
const FIRST_FREE_ID = 100_000;
/** A fixed date, so that bodies are the same in every run. */
const CREATED = "2026-01-05T09:00:00Z";
const EVENTS = [
  "issue_comment",
  "issues",
  "pull_request",
  "pull_request_review",
  "push",
  "release",
  "repository",
];
/** The four permissions of ADR-0002. */
const APP_PERMISSIONS: Readonly<Record<string, string>> = {
  contents: "read",
  issues: "read",
  metadata: "read",
  pull_requests: "read",
};

// --- Data ----------------------------------------------------------------------------------------

const timestamp = z.iso.datetime();
const permissions = z.record(z.string(), z.enum(["read", "write", "admin"]));
const count = z.int().nonnegative();

const accountSchema = z.strictObject({
  id: z.int().positive(),
  login: z.string().min(1),
  name: z.string().nullable().default(null),
  type: z.enum(["User", "Organization"]).default("User"),
});
/** What a test may say about a repository. */
const repositoryFields = z.strictObject({
  name: z.string().regex(/^[\w.-]+$/),
  description: z.string().nullable(),
  private: z.boolean(),
  fork: z.boolean(),
  archived: z.boolean(),
  stars: count,
  forks: count,
  openIssues: count,
  watchers: count,
  size: count,
  language: z.string().nullable(),
  homepage: z.string().nullable(),
  topics: z.array(z.string()),
  defaultBranch: z.string(),
  createdAt: timestamp,
  updatedAt: timestamp,
  pushedAt: timestamp,
});
const REPOSITORY_DEFAULTS = {
  description: null,
  private: false,
  fork: false,
  archived: false,
  stars: 0,
  forks: 0,
  openIssues: 0,
  watchers: 0,
  size: 0,
  language: null,
  homepage: null,
  topics: [],
  defaultBranch: "main",
  createdAt: CREATED,
  updatedAt: CREATED,
  pushedAt: CREATED,
};
/** Only the name is needed. Without an owner, the repository belongs to the first account. */
export const putRepositorySchema = repositoryFields.partial().extend({
  name: repositoryFields.shape.name,
  id: z.int().positive().optional(),
  owner: z.string().optional(),
});
export const updateRepositorySchema = repositoryFields.partial().extend({ id: z.int() });

const installationFields = z.strictObject({
  suspended: z.boolean(),
  permissions,
  /** The granted repositories, or `null` for all of the account. */
  repositoryIds: z.array(z.int()).nullable(),
});
export const updateInstallationSchema = installationFields.partial().extend({ id: z.int() });
const installationSchema = installationFields.partial().extend({
  id: z.int().positive(),
  account: z.string(),
});

export const loadSchema = z.strictObject({
  accounts: z.array(accountSchema).min(1).optional(),
  repositories: z.array(putRepositorySchema).optional(),
  installations: z.array(installationSchema).optional(),
});
export const signInSchema = z.strictObject({
  login: z.string().optional(),
  decision: z.enum(["allow", "deny"]).optional(),
});

type Account = z.infer<typeof accountSchema>;
export type Repository = Readonly<z.infer<typeof repositoryFields>> & {
  readonly id: number;
  readonly ownerId: number;
  /** Earlier names, which GitHub redirects as long as no other repository takes them. */
  readonly formerNames: readonly string[];
};
interface Installation {
  readonly id: number;
  readonly accountId: number;
  readonly suspendedAt: number | null;
  readonly permissions: Readonly<Record<string, string>>;
  readonly repositoryIds: readonly number[] | null;
}

export const OWNER = { id: 1001, login: "demo-owner" };
export const VISITOR = { id: 1002, login: "demo-visitor" };
export const INSTALLATION_ID = 2001;

/** A small start. T-021 adds the scenarios of plan §6. */
const START = loadSchema.parse({
  accounts: [OWNER, VISITOR],
  repositories: ["first-app", "second-app", "third-app"].map((name) => ({ name })),
  installations: [{ id: INSTALLATION_ID, account: OWNER.login }],
});

const required = <T>(value: T | undefined, name: string): T => {
  if (value === undefined) throw new Error(`The fake GitHub has no ${name}`);
  return value;
};
const isSame = (first: string, second: string) => first.toLowerCase() === second.toLowerCase();
/** The object without the fields that are `undefined`. */
const defined = <T extends object>(object: T) =>
  Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };

/** Accounts, repositories and installations. A change replaces objects and edits none. */
export class World {
  readonly #now: Now;
  #accounts: readonly Account[] = [];
  #repositories: readonly Repository[] = [];
  #installations: readonly Installation[] = [];
  #signedInId = OWNER.id;
  #decision: "allow" | "deny" = "allow";
  #lastId = FIRST_FREE_ID;

  constructor(now: Now) {
    this.#now = now;
    this.load(START);
  }

  /** Replaces the parts that are named and keeps the others. */
  load({ accounts, repositories, installations }: z.infer<typeof loadSchema>): void {
    this.#accounts = accounts ?? this.#accounts;
    if (repositories) this.#setRepositories(repositories.map((item) => this.#newRepository(item)));
    if (installations) {
      this.#installations = installations.map((item) => ({
        id: item.id,
        accountId: this.#accountOf(item.account).id,
        suspendedAt: item.suspended ? this.#now() : null,
        permissions: item.permissions ?? APP_PERMISSIONS,
        repositoryIds: item.repositoryIds ?? null,
      }));
    }
  }

  state() {
    return {
      accounts: this.#accounts,
      repositories: this.#repositories,
      installations: this.#installations,
    };
  }

  signIn({ login, decision }: z.infer<typeof signInSchema>): void {
    if (login !== undefined) this.#signedInId = this.#accountOf(login).id;
    this.#decision = decision ?? this.#decision;
  }

  /** The account that agrees on GitHub's pages, or `null` if it refuses. */
  consent = (): number | null => (this.#decision === "allow" ? this.#signedInId : null);

  account(id: number): Account {
    return required(
      this.#accounts.find((account) => account.id === id),
      `account ${id}`,
    );
  }

  #accountOf(login: string): Account {
    return required(
      this.#accounts.find((account) => isSame(account.login, login)),
      `account ${login}`,
    );
  }

  // --- Repositories ------------------------------------------------------------------------------

  #newRepository({ id, owner, name, ...rest }: z.infer<typeof putRepositorySchema>): Repository {
    const { login: firstLogin } = required(this.#accounts[0], "account");
    return {
      ...REPOSITORY_DEFAULTS,
      ...defined(rest),
      name,
      id: id ?? ++this.#lastId,
      ownerId: this.#accountOf(owner ?? firstLogin).id,
      formerNames: [],
    };
  }

  #setRepositories(repositories: readonly Repository[]): void {
    const ids = new Set(repositories.map(({ id }) => id));
    const names = new Set(repositories.map((item) => this.fullName(item).toLowerCase()));
    if (ids.size < repositories.length || names.size < repositories.length) {
      throw new Error("Two repositories have the same ID or the same name");
    }
    this.#repositories = repositories;
  }

  fullName = (repository: Repository): string =>
    `${this.account(repository.ownerId).login}/${repository.name}`;

  repository(id: number): Repository | undefined {
    return this.#repositories.find((repository) => repository.id === id);
  }

  /** The repository with this name now, or one that had it before. */
  findRepository(owner: string, name: string) {
    const ofOwner = this.#repositories.filter(({ ownerId }) =>
      isSame(this.account(ownerId).login, owner),
    );
    const current = ofOwner.find((repository) => isSame(repository.name, name));
    if (current) return { repository: current, isMoved: false };
    const former = ofOwner.find((item) => item.formerNames.some((old) => isSame(old, name)));
    return former && { repository: former, isMoved: true };
  }

  putRepository(input: z.infer<typeof putRepositorySchema>): Repository {
    const added = this.#newRepository(input);
    this.#setRepositories([...this.#repositories, added]);
    return added;
  }

  updateRepository({ id, ...change }: z.infer<typeof updateRepositorySchema>): Repository {
    const old = required(this.repository(id), `repository ${id}`);
    const isRenamed = change.name !== undefined && !isSame(change.name, old.name);
    const changed: Repository = {
      ...old,
      updatedAt: new Date(this.#now()).toISOString(),
      ...defined(change),
      formerNames: isRenamed ? [...old.formerNames, old.name] : old.formerNames,
    };
    this.#setRepositories(this.#repositories.map((item) => (item.id === id ? changed : item)));
    return changed;
  }

  removeRepository(id: number): void {
    required(this.repository(id), `repository ${id}`);
    this.#repositories = this.#repositories.filter((repository) => repository.id !== id);
  }

  // --- Installations -----------------------------------------------------------------------------

  get installations(): readonly Installation[] {
    return this.#installations;
  }

  installation(id: number): Installation | undefined {
    return this.#installations.find((installation) => installation.id === id);
  }

  updateInstallation({ id, suspended, ...change }: z.infer<typeof updateInstallationSchema>): void {
    const old = required(this.installation(id), `installation ${id}`);
    const isSuspended = suspended ?? old.suspendedAt !== null;
    const changed: Installation = {
      ...old,
      ...defined(change),
      suspendedAt: isSuspended ? (old.suspendedAt ?? this.#now()) : null,
    };
    this.#installations = this.#installations.map((item) => (item.id === id ? changed : item));
  }

  removeInstallation(id: number): void {
    required(this.installation(id), `installation ${id}`);
    this.#installations = this.#installations.filter((installation) => installation.id !== id);
  }

  /** The installation of an account, new if it has none. */
  install(accountId: number): Installation {
    const known = this.#installations.find((item) => item.accountId === accountId);
    if (known) return known;
    const added: Installation = {
      id: ++this.#lastId,
      accountId,
      suspendedAt: null,
      permissions: APP_PERMISSIONS,
      repositoryIds: null,
    };
    this.#installations = [...this.#installations, added];
    return added;
  }

  granted({ accountId, repositoryIds }: Installation): readonly Repository[] {
    return this.#repositories.filter(({ id, ownerId }) =>
      repositoryIds === null ? ownerId === accountId : repositoryIds.includes(id),
    );
  }

  /** The repositories that a token of an installation reaches. */
  reachable({ installationId, repositoryIds }: InstallationCaller): readonly Repository[] {
    const installation = this.installation(installationId);
    const all = installation ? this.granted(installation) : [];
    return repositoryIds === null ? all : all.filter(({ id }) => repositoryIds.includes(id));
  }

  /**
   * Whether GitHub shows a repository to a caller. "Some endpoints can also be used to access
   * public resources without these permissions", so a public one is shown to everybody, also after
   * the owner took it away from the App. Only the list of the installation shows what is granted.
   * https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
   */
  canSee(caller: Caller, repository: Repository): boolean {
    if (!repository.private) return true;
    const isIn = (list: readonly Repository[]) => list.some(({ id }) => id === repository.id);
    if (caller.type === "installation") return isIn(this.reachable(caller));
    // A user token reaches what both the user and the App can reach.
    const isOwner = caller.type === "user" && caller.accountId === repository.ownerId;
    return isOwner && this.#installations.some((item) => isIn(this.granted(item)));
  }
}

// --- Bodies --------------------------------------------------------------------------------------

const nodeId = (type: string, id: number) => Buffer.from(`${type}:${id}`).toString("base64url");

function accountBody({ id, login, type }: Account, { api, web }: Origins) {
  const url = `${api}/users/${login}`;
  return {
    login,
    id,
    node_id: nodeId(type, id),
    // The browser may load avatars only from this host (ADR-0006); a browser test answers it.
    avatar_url: `https://avatars.githubusercontent.com/u/${id}?v=4`,
    gravatar_id: "",
    url,
    html_url: `${web}/${login}`,
    followers_url: `${url}/followers`,
    following_url: `${url}/following{/other_user}`,
    gists_url: `${url}/gists{/gist_id}`,
    starred_url: `${url}/starred{/owner}{/repo}`,
    subscriptions_url: `${url}/subscriptions`,
    organizations_url: `${url}/orgs`,
    repos_url: `${url}/repos`,
    events_url: `${url}/events{/privacy}`,
    received_events_url: `${url}/received_events`,
    type,
    site_admin: false,
  };
}

/** The addresses below a repository, by the name of the field without `_url`. */
const REPOSITORY_ADDRESSES = {
  archive: "/{archive_format}{/ref}",
  assignees: "/assignees{/user}",
  blobs: "/git/blobs{/sha}",
  branches: "/branches{/branch}",
  collaborators: "/collaborators{/collaborator}",
  comments: "/comments{/number}",
  commits: "/commits{/sha}",
  compare: "/compare/{base}...{head}",
  contents: "/contents/{+path}",
  contributors: "/contributors",
  deployments: "/deployments",
  downloads: "/downloads",
  events: "/events",
  forks: "/forks",
  git_commits: "/git/commits{/sha}",
  git_refs: "/git/refs{/sha}",
  git_tags: "/git/tags{/sha}",
  hooks: "/hooks",
  issue_comment: "/issues/comments{/number}",
  issue_events: "/issues/events{/number}",
  issues: "/issues{/number}",
  keys: "/keys{/key_id}",
  labels: "/labels{/name}",
  languages: "/languages",
  merges: "/merges",
  milestones: "/milestones{/number}",
  notifications: "/notifications{?since,all,participating}",
  pulls: "/pulls{/number}",
  releases: "/releases{/id}",
  stargazers: "/stargazers",
  statuses: "/statuses/{sha}",
  subscribers: "/subscribers",
  subscription: "/subscription",
  tags: "/tags",
  teams: "/teams",
  trees: "/git/trees{/sha}",
};

function repositoryBody(world: World, repository: Repository, origins: Origins) {
  const fullName = world.fullName(repository);
  const url = `${origins.api}/repos/${fullName}`;
  const htmlUrl = `${origins.web}/${fullName}`;
  const { host, hostname } = new URL(origins.web);
  return {
    id: repository.id,
    node_id: nodeId("Repository", repository.id),
    name: repository.name,
    full_name: fullName,
    private: repository.private,
    owner: accountBody(world.account(repository.ownerId), origins),
    html_url: htmlUrl,
    description: repository.description,
    fork: repository.fork,
    url,
    ...Object.fromEntries(
      Object.entries(REPOSITORY_ADDRESSES).map(([name, path]) => [`${name}_url`, `${url}${path}`]),
    ),
    git_url: `git://${host}/${fullName}.git`,
    ssh_url: `git@${hostname}:${fullName}.git`,
    clone_url: `${htmlUrl}.git`,
    svn_url: htmlUrl,
    mirror_url: null,
    homepage: repository.homepage,
    language: repository.language,
    size: repository.size,
    // GitHub counts stars as watchers too; the people who watch are `subscribers_count`.
    stargazers_count: repository.stars,
    watchers_count: repository.stars,
    watchers: repository.stars,
    forks_count: repository.forks,
    forks: repository.forks,
    open_issues_count: repository.openIssues,
    open_issues: repository.openIssues,
    has_issues: true,
    has_projects: true,
    has_wiki: true,
    has_pages: false,
    has_discussions: false,
    archived: repository.archived,
    disabled: false,
    license: null,
    topics: repository.topics,
    visibility: repository.private ? "private" : "public",
    default_branch: repository.defaultBranch,
    created_at: repository.createdAt,
    updated_at: repository.updatedAt,
    pushed_at: repository.pushedAt,
    permissions: { admin: false, maintain: false, push: false, triage: false, pull: true },
  };
}

function installationBody(world: World, auth: Auth, item: Installation, origins: Origins) {
  const account = world.account(item.accountId);
  return {
    id: item.id,
    account: accountBody(account, origins),
    repository_selection: item.repositoryIds === null ? "all" : "selected",
    access_tokens_url: `${origins.api}/app/installations/${item.id}/access_tokens`,
    repositories_url: `${origins.api}/installation/repositories`,
    html_url: `${origins.web}/settings/installations/${item.id}`,
    app_id: auth.app.id,
    client_id: auth.app.clientId,
    app_slug: auth.app.slug,
    target_id: account.id,
    target_type: account.type,
    permissions: item.permissions,
    events: EVENTS,
    created_at: CREATED,
    updated_at: CREATED,
    single_file_name: null,
    has_multiple_single_files: false,
    single_file_paths: [],
    suspended_by: item.suspendedAt === null ? null : accountBody(account, origins),
    suspended_at: item.suspendedAt === null ? null : new Date(item.suspendedAt).toISOString(),
  };
}

function appBody(world: World, { app }: Auth, origins: Origins) {
  return {
    id: app.id,
    slug: app.slug,
    node_id: nodeId("App", app.id),
    client_id: app.clientId,
    owner: accountBody(world.account(OWNER.id), origins),
    name: app.name,
    description: null,
    external_url: new URL(app.callbackUrls[0] ?? origins.web).origin,
    html_url: `${origins.web}/apps/${app.slug}`,
    created_at: CREATED,
    updated_at: CREATED,
    permissions: APP_PERMISSIONS,
    events: EVENTS,
    installations_count: world.installations.length,
  };
}

function userBody(world: World, accountId: number, origins: Origins) {
  const account = world.account(accountId);
  const owned = world.state().repositories.filter(({ ownerId }) => ownerId === accountId);
  const ownedPrivate = owned.filter((repository) => repository.private).length;
  return {
    ...accountBody(account, origins),
    name: account.name,
    company: null,
    blog: null,
    location: null,
    email: null,
    hireable: null,
    bio: null,
    public_repos: owned.length - ownedPrivate,
    public_gists: 0,
    followers: 0,
    following: 0,
    created_at: CREATED,
    updated_at: CREATED,
    private_gists: 0,
    total_private_repos: ownedPrivate,
    owned_private_repos: ownedPrivate,
    disk_usage: 0,
    collaborators: 0,
    two_factor_authentication: true,
  };
}

// --- Pages ---------------------------------------------------------------------------------------

const positive = (text: string | undefined, otherwise: number) =>
  /^[1-9]\d{0,8}$/.test(text ?? "") ? Number(text) : otherwise;

/** One page and its `link` header, which is left out when everything fits on one page. */
export function paginate<T>(items: readonly T[], { url, query }: Pick<Call, "url" | "query">) {
  const size = Math.min(LARGEST_PAGE, positive(query.per_page, DEFAULT_PAGE));
  const page = positive(query.page, 1);
  const last = Math.max(1, Math.ceil(items.length / size));
  const link = (name: string, number: number) => {
    const address = new URL(url);
    address.searchParams.set("page", String(number));
    return `<${address.href}>; rel="${name}"`;
  };
  const links = [
    ...(page > 1 ? [link("prev", page - 1)] : []),
    ...(page < last ? [link("next", page + 1), link("last", last)] : []),
    ...(page > 1 ? [link("first", 1)] : []),
  ];
  return {
    items: items.slice((page - 1) * size, page * size),
    headers: last > 1 ? { link: links.join(", ") } : undefined,
  };
}

// --- Endpoints -----------------------------------------------------------------------------------

const tokenRequestSchema = z.object({
  permissions: permissions.optional(),
  repositories: z.array(z.string()).max(MOST_TOKEN_REPOSITORIES).optional(),
  repository_ids: z.array(z.int()).max(MOST_TOKEN_REPOSITORIES).optional(),
});
const LEVELS = ["read", "write", "admin"];
const notFound = problem(404, "Not Found");

function createToken(world: World, auth: Auth, { params, body, origins }: Call): Answer {
  const installation = world.installation(Number(params.installation_id));
  if (!installation) return notFound;
  if (installation.suspendedAt !== null) {
    return problem(403, "This installation has been suspended");
  }
  const wanted = tokenRequestSchema.safeParse(body);
  if (!wanted.success) return problem(422, "Invalid request");

  const tokenPermissions = wanted.data.permissions ?? installation.permissions;
  const isTooMuch = Object.entries(tokenPermissions).some(
    ([name, level]) =>
      LEVELS.indexOf(level) > LEVELS.indexOf(installation.permissions[name] ?? "none"),
  );
  if (isTooMuch) {
    return problem(422, "The permissions requested are not granted to this installation.");
  }

  const { repositories: names = [], repository_ids: ids = [] } = wanted.data;
  const isLimited = names.length + ids.length > 0;
  const granted = world.granted(installation);
  const byName = names.map((name) => granted.find((repository) => isSame(repository.name, name)));
  const byId = ids.map((id) => granted.find((repository) => repository.id === id));
  const chosen = [...new Set([...byName, ...byId])].filter(
    (repository) => repository !== undefined,
  );
  if ([...byName, ...byId].includes(undefined)) {
    return problem(422, "There is at least one repository that is not accessible to this App.");
  }

  const { token, expiresAt } = auth.issueInstallationToken({
    type: "installation",
    installationId: installation.id,
    permissions: tokenPermissions,
    repositoryIds: isLimited ? chosen.map(({ id }) => id) : null,
  });
  return {
    status: 201,
    body: {
      token,
      expires_at: new Date(expiresAt).toISOString().replace(/\.\d+Z$/, "Z"),
      permissions: tokenPermissions,
      repository_selection: isLimited || installation.repositoryIds !== null ? "selected" : "all",
      ...(isLimited && {
        repositories: chosen.map((repository) => repositoryBody(world, repository, origins)),
      }),
    },
  };
}

/** The page of GitHub on which the owner installs the App. It agrees at once. */
function install(world: World, { app }: Auth, { params, query }: Call): Answer {
  const accountId = world.consent();
  // A private App can only be installed on the account that owns it.
  if (params.slug !== app.slug || accountId !== OWNER.id) return notFound;
  const { id } = world.install(accountId);
  if (app.setupUrl === null) return { status: 200, body: "The App is installed." };
  const { state } = query;
  return redirect(app.setupUrl, { installation_id: String(id), setup_action: "install", state });
}

function listRepositories(world: World, caller: InstallationCaller, call: Call): Answer {
  const all = world.reachable(caller);
  const { items, headers } = paginate(all, call);
  const isAll =
    caller.repositoryIds === null &&
    world.installation(caller.installationId)?.repositoryIds === null;
  return {
    status: 200,
    headers,
    body: {
      total_count: all.length,
      repository_selection: isAll ? "all" : "selected",
      repositories: items.map((item) => repositoryBody(world, item, call.origins)),
    },
  };
}

export const appRoutes = (world: World, auth: Auth): readonly Route[] => [
  {
    service: "web",
    method: "GET",
    path: "/apps/{slug}/installations/new",
    kind: "installation_page",
    handle: (call) => install(world, auth, call),
  },
  {
    service: "api",
    method: "GET",
    path: "/user",
    kind: "user",
    callers: ["user"],
    handle: ({ caller, origins }) =>
      caller.type === "user"
        ? { status: 200, body: userBody(world, caller.accountId, origins) }
        : notFound,
  },
  {
    service: "api",
    method: "GET",
    path: "/app",
    kind: "app",
    callers: ["app"],
    handle: ({ origins }) => ({ status: 200, body: appBody(world, auth, origins) }),
  },
  {
    service: "api",
    method: "GET",
    path: "/app/installations",
    kind: "installation_list",
    callers: ["app"],
    handle(call) {
      const { items, headers } = paginate(world.installations, call);
      const body = items.map((item) => installationBody(world, auth, item, call.origins));
      return { status: 200, headers, body };
    },
  },
  {
    service: "api",
    method: "GET",
    path: "/app/installations/{installation_id}",
    kind: "installation",
    callers: ["app"],
    handle({ params, origins }) {
      const installation = world.installation(Number(params.installation_id));
      return installation
        ? { status: 200, body: installationBody(world, auth, installation, origins) }
        : notFound;
    },
  },
  {
    service: "api",
    method: "POST",
    path: "/app/installations/{installation_id}/access_tokens",
    kind: "token",
    callers: ["app"],
    handle: (call) => createToken(world, auth, call),
  },
  {
    service: "api",
    method: "DELETE",
    path: "/installation/token",
    kind: "token_revocation",
    callers: ["installation"],
    handle({ token }) {
      auth.revoke(token);
      return { status: 204 };
    },
  },
  {
    service: "api",
    method: "GET",
    path: "/installation/repositories",
    kind: "repository_list",
    callers: ["installation"],
    permission: "metadata",
    handle: (call) =>
      call.caller.type === "installation" ? listRepositories(world, call.caller, call) : notFound,
  },
  {
    service: "api",
    method: "GET",
    path: "/repos/{owner}/{repo}",
    kind: "repository",
    permission: "metadata",
    handle({ repository, origins }) {
      if (!repository) return notFound;
      return {
        status: 200,
        modifiedAt: Math.max(Date.parse(repository.updatedAt), Date.parse(repository.pushedAt)),
        body: {
          ...repositoryBody(world, repository, origins),
          network_count: repository.forks,
          subscribers_count: repository.watchers,
        },
      };
    },
  },
];
