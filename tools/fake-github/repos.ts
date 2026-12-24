/**
 * What is inside a repository: issues, pull requests, releases, milestones, files, contributors.
 *
 * Sources, read on 2026-12-24:
 * - https://docs.github.com/en/rest/issues/issues#list-repository-issues
 * - https://docs.github.com/en/rest/issues/milestones#list-milestones
 * - https://docs.github.com/en/rest/releases/releases#list-releases
 * - https://docs.github.com/en/rest/git/blobs#get-a-blob
 * - https://docs.github.com/en/rest/repos/contents#get-repository-content
 * - https://docs.github.com/en/rest/repos/repos#list-repository-contributors
 * - https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
 * - field names: https://github.com/github/rest-api-description, version 2026-03-10
 *
 * Not documented, so T-136 compares it: that the author of a deleted account is `null` here (the
 * schema allows it; the real API may name the account `ghost`), the order of equal values, where
 * milestones without a due date go, and the line length of Base64. An installation needs the
 * permission `issues` for milestones here; GitHub also accepts `pull_requests`.
 * Left out: assignees, reactions, issue types, assets of releases, directories and media types
 * other than JSON and raw. Raw content is sent as UTF-8 text.
 */
import { paginate, type Repository, type World } from "./app";
import {
  associationOf,
  hashOf,
  isOpen,
  isSameLogin,
  itemNodeId,
  labelColor,
  nodeId,
  personOf,
  progressOf,
  releaseAuthor,
  releaseName,
  type Content,
  type Contents,
  type Item,
  type Milestone,
  type Release,
} from "./contents";
import { problem, Refusal, type Answer } from "./limits";
import type { Call, Origins, Route } from "./server";

const LINKED_CONTRIBUTORS = 500;
const LARGEST_CONTENT = 1_048_576;
const BASE64_LINE = 60;

// --- Bodies --------------------------------------------------------------------------------------

/** The form `simple-user`. */
function personBody(world: World, login: string | null, { api, web }: Origins) {
  if (login === null) return null;
  const { id, login: name, type } = personOf(world, login);
  const url = `${api}/users/${encodeURIComponent(name)}`;
  return {
    login: name,
    id,
    node_id: nodeId(type, id),
    avatar_url: `https://avatars.githubusercontent.com/u/${id}?v=4`,
    gravatar_id: "",
    url,
    html_url: `${web}/${type === "Bot" ? `apps/${name.replace("[bot]", "")}` : name}`,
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

/** Where a repository is, in both forms. */
interface Place {
  readonly world: World;
  readonly repository: Repository;
  readonly content: Content;
  readonly origins: Origins;
  readonly api: string;
  readonly web: string;
}

const labelBody = ({ api }: Place, name: string) => {
  const id = parseInt(hashOf(name).slice(0, 7), 16);
  return {
    id,
    node_id: nodeId("Label", id),
    url: `${api}/labels/${encodeURIComponent(name)}`,
    name,
    description: null,
    color: labelColor(name),
    default: false,
  };
};

function milestoneBody(place: Place, milestone: Milestone) {
  const { world, repository, content, origins, api, web } = place;
  const url = `${api}/milestones/${milestone.number}`;
  const { open, closed } = progressOf(content, milestone);
  return {
    url,
    html_url: `${web}/milestone/${milestone.number}`,
    labels_url: `${url}/labels`,
    id: milestone.id,
    node_id: nodeId("Milestone", milestone.id),
    number: milestone.number,
    state: milestone.state,
    title: milestone.title,
    description: milestone.description,
    creator: personBody(world, world.account(repository.ownerId).login, origins),
    open_issues: open,
    closed_issues: closed,
    created_at: milestone.createdAt,
    updated_at: milestone.updatedAt,
    closed_at: milestone.closedAt,
    due_on: milestone.dueOn,
  };
}

function itemBody(place: Place, item: Item) {
  const { world, repository, content, origins, api, web } = place;
  const url = `${api}/issues/${item.number}`;
  const isPull = item.kind === "pull";
  const htmlUrl = `${web}/${isPull ? "pull" : "issues"}/${item.number}`;
  const milestone = content.milestones.find(({ number }) => number === item.milestone);
  return {
    url,
    repository_url: api,
    labels_url: `${url}/labels{/name}`,
    comments_url: `${url}/comments`,
    events_url: `${url}/events`,
    html_url: htmlUrl,
    id: item.id,
    node_id: itemNodeId(item),
    number: item.number,
    title: item.title,
    user: personBody(world, item.author, origins),
    labels: item.labels.map((name) => labelBody(place, name)),
    state: isOpen(item) ? "open" : "closed",
    locked: false,
    assignees: [],
    milestone: milestone ? milestoneBody(place, milestone) : null,
    comments: item.comments.length,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
    closed_at: item.closedAt,
    author_association: associationOf(world, repository, content, item.author),
    active_lock_reason: null,
    body: item.body,
    state_reason: isOpen(item) || isPull ? null : "completed",
    ...(isPull && {
      draft: item.draft,
      pull_request: {
        url: `${api}/pulls/${item.number}`,
        html_url: htmlUrl,
        diff_url: `${htmlUrl}.diff`,
        patch_url: `${htmlUrl}.patch`,
        merged_at: item.state === "merged" ? item.closedAt : null,
      },
    }),
  };
}

function releaseBody({ world, repository, origins, api, web }: Place, release: Release) {
  const url = `${api}/releases/${release.id}`;
  const tag = encodeURIComponent(release.tag);
  return {
    url,
    html_url: `${web}/releases/tag/${tag}`,
    assets_url: `${url}/assets`,
    upload_url: `${url}/assets{?name,label}`,
    tarball_url: `${api}/tarball/${tag}`,
    zipball_url: `${api}/zipball/${tag}`,
    id: release.id,
    node_id: nodeId("Release", release.id),
    tag_name: release.tag,
    target_commitish: repository.defaultBranch,
    name: releaseName(release),
    body: release.body,
    draft: release.draft,
    prerelease: release.prerelease,
    created_at: release.createdAt,
    published_at: release.createdAt,
    author: personBody(world, releaseAuthor(world, repository, release), origins),
    assets: [],
  };
}

const toBase64 = (bytes: Buffer): string =>
  bytes.toString("base64").replace(new RegExp(`.{1,${BASE64_LINE}}`, "g"), "$&\n");

// --- Parameters ----------------------------------------------------------------------------------

const invalid = (field: string): Refusal =>
  new Refusal({
    status: 422,
    body: {
      message: "Validation Failed",
      errors: [{ resource: "Search", field, code: "invalid" }],
      documentation_url: "https://docs.github.com/rest",
      status: "422",
    },
  });

function choose<T extends string>(call: Call, name: string, values: readonly [T, ...T[]]): T {
  const value = call.query[name];
  if (value === undefined) return values[0];
  const known = values.find((item) => item === value);
  if (known === undefined) throw invalid(name);
  return known;
}

/** A parameter that is not made must not look as if it had no effect. */
function refuseUnsupported({ query }: Call, names: readonly string[]): void {
  const found = names.find((name) => name in query);
  if (found !== undefined) {
    throw new Refusal(problem(501, `The fake GitHub has no parameter ${found}`));
  }
}

const sorted = <T>(
  items: readonly T[],
  direction: "asc" | "desc",
  ...keys: readonly ((item: T) => number)[]
): readonly T[] => {
  const sign = direction === "asc" ? 1 : -1;
  return items.toSorted(
    (first, second) =>
      sign * (keys.map((key) => key(first) - key(second)).find((difference) => difference) ?? 0),
  );
};

function filterItems(call: Call, items: readonly Item[]): readonly Item[] {
  const { creator, since, labels, milestone } = call.query;
  const state = choose(call, "state", ["open", "closed", "all"]);
  const start = since === undefined ? -Infinity : Date.parse(since);
  if (Number.isNaN(start)) throw invalid("since");
  const isInMilestone = ({ milestone: own }: Item): boolean => {
    if (milestone === undefined) return true;
    if (milestone === "*") return own !== null;
    return milestone === "none" ? own === null : String(own) === milestone;
  };
  return items.filter(
    (item) =>
      (state === "all" || isOpen(item) === (state === "open")) &&
      (creator === undefined || isSameLogin(item.author, creator)) &&
      Date.parse(item.updatedAt) >= start &&
      (labels === undefined || labels.split(",").every((label) => item.labels.includes(label))) &&
      isInMilestone(item),
  );
}

// --- Endpoints -----------------------------------------------------------------------------------

const notFound = problem(404, "Not Found");

function listItems(place: Place, call: Call): Answer {
  refuseUnsupported(call, ["assignee", "type", "mentioned", "issue_field_values"]);
  const direction = choose(call, "direction", ["desc", "asc"]);
  const key = {
    created: ({ createdAt }: Item) => Date.parse(createdAt),
    updated: ({ updatedAt }: Item) => Date.parse(updatedAt),
    comments: ({ comments }: Item) => comments.length,
  }[choose(call, "sort", ["created", "updated", "comments"])];
  const all = sorted(filterItems(call, place.content.items), direction, key, (item) => item.number);
  const { items, headers } = paginate(all, call);
  return { status: 200, headers, body: items.map((item) => itemBody(place, item)) };
}

function listReleases(place: Place, call: Call): Answer {
  // "Only users with push access will receive listings for draft releases."
  const visible = place.content.releases.filter(({ draft }) => !draft);
  const all = sorted(
    visible,
    "desc",
    ({ createdAt }) => Date.parse(createdAt),
    ({ id }) => id,
  );
  const { items, headers } = paginate(all, call);
  return { status: 200, headers, body: items.map((item) => releaseBody(place, item)) };
}

function listMilestones(place: Place, call: Call): Answer {
  const state = choose(call, "state", ["open", "closed", "all"]);
  const direction = choose(call, "direction", ["asc", "desc"]);
  const completeness = (milestone: Milestone) => {
    const { open, closed } = progressOf(place.content, milestone);
    return closed / Math.max(1, open + closed);
  };
  const key = {
    due_on: ({ dueOn }: Milestone) =>
      dueOn === null ? Number.MAX_SAFE_INTEGER : Date.parse(dueOn),
    completeness,
  }[choose(call, "sort", ["due_on", "completeness"])];
  const visible = place.content.milestones.filter(
    (milestone) => state === "all" || milestone.state === state,
  );
  const all = sorted(visible, direction, key, ({ number }) => number);
  const { items, headers } = paginate(all, call);
  return { status: 200, headers, body: items.map((item) => milestoneBody(place, item)) };
}

const isRaw = ({ headers }: Call): boolean =>
  headers.accept?.includes("application/vnd.github.raw") ?? false;
const rawAnswer = (bytes: Buffer): Answer => ({
  status: 200,
  headers: { "content-type": "application/vnd.github.raw+json; charset=utf-8" },
  body: bytes.toString(),
});

function getBlob({ content, api }: Place, call: Call): Answer {
  const { file_sha: sha = "" } = call.params;
  if (!/^[0-9a-f]{40}$/.test(sha)) return problem(422, "The sha parameter must be exactly 40 hex");
  const bytes = content.blobs.get(sha);
  if (!bytes) return notFound;
  if (isRaw(call)) return rawAnswer(bytes);
  return {
    status: 200,
    body: {
      sha,
      node_id: Buffer.from(`Blob:${sha}`).toString("base64url"),
      size: bytes.length,
      url: `${api}/git/blobs/${sha}`,
      content: toBase64(bytes),
      encoding: "base64",
    },
  };
}

/** Between 1 and 100 MB, `content` is empty and `encoding` is `none`. */
function getContents({ repository, content, api, web }: Place, call: Call): Answer {
  refuseUnsupported(call, ["ref"]);
  const { first = "", second, third, fourth } = call.params;
  const path = [first, second, third, fourth].filter((part) => part !== undefined).join("/");
  const file = content.files.find((item) => item.path === path);
  const bytes = file && content.blobs.get(file.sha);
  if (!file || !bytes) return notFound;
  if (isRaw(call)) return rawAnswer(bytes);
  const isLarge = file.size > LARGEST_CONTENT;
  const links = {
    self: `${api}/contents/${path}?ref=${repository.defaultBranch}`,
    git: `${api}/git/blobs/${file.sha}`,
    html: `${web}/blob/${repository.defaultBranch}/${path}`,
  };
  return {
    status: 200,
    body: {
      type: "file",
      encoding: isLarge ? "none" : "base64",
      size: file.size,
      name: path.split("/").at(-1),
      path,
      content: isLarge ? "" : toBase64(bytes),
      sha: file.sha,
      url: links.self,
      git_url: links.git,
      html_url: links.html,
      download_url: null,
      _links: links,
    },
  };
}

/** "Only the first 500 author email addresses in the repository link to GitHub users." */
function listContributors({ world, content, origins }: Place, call: Call): Answer {
  if (content.commits === 0) return { status: 204 };
  const all = sorted(content.contributors, "desc", ({ contributions }) => contributions);
  const linked = all.slice(0, LINKED_CONTRIBUTORS).map(({ login, contributions }) => ({
    ...personBody(world, login, origins),
    contributions,
  }));
  const isWithAnonymous = ["1", "true"].includes(call.query.anon ?? "");
  const anonymous = all.slice(LINKED_CONTRIBUTORS).map(({ login, contributions }) => ({
    type: "Anonymous",
    name: login,
    email: `${login}@example.invalid`,
    contributions,
  }));
  const { items, headers } = paginate([...linked, ...(isWithAnonymous ? anonymous : [])], call);
  return { status: 200, headers, body: items };
}

/** The path of a file has up to four parts, because a route has a fixed number of them. */
const CONTENT_PATHS = ["{first}", "{second}", "{third}", "{fourth}"].map(
  (_, index, parts) => `/contents/${parts.slice(0, index + 1).join("/")}`,
);

export function contentRoutes(contents: Contents, world: World): readonly Route[] {
  const route = (
    path: string,
    kind: string,
    permission: string,
    answer: (place: Place, call: Call) => Answer,
  ): Route => ({
    service: "api",
    method: "GET",
    path: `/repos/{owner}/{repo}${path}`,
    kind,
    permission,
    handle(call) {
      const { repository, origins } = call;
      if (!repository) return notFound;
      const fullName = world.fullName(repository);
      const place: Place = {
        world,
        repository,
        content: contents.of(repository),
        origins,
        api: `${origins.api}/repos/${fullName}`,
        web: `${origins.web}/${fullName}`,
      };
      return answer(place, call);
    },
  });
  return [
    route("/issues", "issue_list", "issues", listItems),
    route("/releases", "release_list", "contents", listReleases),
    route("/milestones", "milestone_list", "issues", listMilestones),
    route("/git/blobs/{file_sha}", "blob", "contents", getBlob),
    ...CONTENT_PATHS.map((path) => route(path, "contents", "contents", getContents)),
    route("/contributors", "contributor_list", "metadata", listContributors),
  ];
}
