import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { INSTALLATION_ID, OWNER } from "./app";
import { startFakeGithub, type FakeGithub } from "./server";

const NAME = `${OWNER.login}/first-app`;
const HERE = { owner: OWNER.login, name: "first-app" };

interface GraphqlError {
  readonly type?: string;
  readonly message: string;
  readonly path?: readonly (string | number)[];
  readonly extensions?: { readonly code: string };
}
interface Result {
  readonly data?: Record<string, unknown> | null;
  readonly errors?: readonly GraphqlError[];
}

let fake: FakeGithub;

beforeEach(async () => {
  fake = await startFakeGithub();
  fake.control.setClock({ at: "2026-12-03T10:00:00Z" });
});
afterEach(() => fake.close());

const send = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(new URL("/graphql", fake.urls.api), {
    method: "POST",
    headers: { authorization: `Bearer ${fake.installationToken()}`, ...headers },
    body: JSON.stringify(body),
  });
const ask = async (query: string, variables: unknown = HERE) =>
  (await (await send({ query, variables })).json()) as Result;
const dataOf = async (query: string, variables: unknown = HERE) => {
  const { data, errors } = await ask(query, variables);
  expect(errors).toBeUndefined();
  return data;
};
/** Selects fields of the first repository. */
const inRepository = (fields: string) =>
  `query Q($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`;
const codeOf = async (query: string, variables: unknown = HERE) => {
  const { data, errors } = await ask(query, variables);
  expect(data).toBeUndefined();
  return errors?.[0]?.extensions?.code;
};

describe("what DevBoard reads", () => {
  test("the head commit, the number of commits, and hash and size of known files", async () => {
    fake.control.putContent({
      repository: NAME,
      commits: 42,
      files: { "ROADMAP.md": "hello\n", "docs/product/prd.md": "prd" },
    });
    const data = await dataOf(
      inRepository(`
        databaseId nameWithOwner isPrivate
        defaultBranchRef { name target { oid ... on Commit { committedDate history(first: 1) { totalCount } } } }
        roadmap: object(expression: "HEAD:ROADMAP.md") { ...file }
        prd: object(expression: "main:docs/product/prd.md") { ...file }
        none: object(expression: "HEAD:docs/roadmap.md") { ...file }
      `) + "fragment file on Blob { oid byteSize }",
    );

    expect(data).toEqual({
      repository: {
        databaseId: fake.control.state().repositories[0]?.id,
        nameWithOwner: NAME,
        isPrivate: false,
        defaultBranchRef: {
          name: "main",
          target: {
            oid: expect.stringMatching(/^[0-9a-f]{40}$/) as string,
            committedDate: "2026-01-05T09:00:00Z",
            history: { totalCount: 42 },
          },
        },
        roadmap: { oid: "ce013625030ba8dba906f756967f9e9ca394464a", byteSize: 6 },
        prd: { oid: expect.any(String) as string, byteSize: 3 },
        none: null,
      },
    });
  });

  test("every field of the table has a value from the data", async () => {
    const AT = "2026-12-01T08:00:00Z";
    const said = { author: "demo-reviewer", body: "Text", at: AT };
    fake.control.putContent({
      repository: NAME,
      commits: 2,
      files: { "a.md": "hello\n" },
      items: [
        {
          title: "Bug",
          body: "Broken",
          author: null,
          createdAt: AT,
          milestone: 1,
          labels: ["bug"],
        },
        {
          kind: "pull",
          title: "Fix",
          author: "helper[bot]",
          state: "merged",
          createdAt: AT,
          closedAt: AT,
          comments: [said],
          reviews: [{ ...said, state: "APPROVED", comments: [said] }],
        },
      ],
      milestones: [{ title: "One", description: "Plan", dueOn: AT, createdAt: AT }],
      releases: [{ tag: "v1", body: "Notes", createdAt: AT }],
    });
    const item = `id number title body url state closed closedAt createdAt updatedAt databaseId
      fullDatabaseId authorAssociation author { __typename login url avatarUrl }
      repository { name }`;
    const comment = `id databaseId fullDatabaseId body createdAt updatedAt authorAssociation
      author { login ... on User { id databaseId name } }`;
    const page = "pageInfo { hasNextPage hasPreviousPage startCursor endCursor }";
    const data = await dataOf(
      inRepository(`
        id owner { id login url } description homepageUrl url isFork isArchived visibility
        stargazerCount forkCount createdAt updatedAt pushedAt
        defaultBranchRef { id prefix target { id ... on Commit { authoredDate message messageHeadline
          url history(first: 2) { nodes { oid } edges { cursor node { message } } ${page} } } } }
        object(expression: "HEAD:a.md") { id ... on Blob { text isTruncated } }
        issue(number: 1) { ${item} stateReason labels(first: 1) { nodes { id name color } }
          milestone { id number title description state dueOn createdAt updatedAt closedAt url
            openIssueCount closedIssueCount progressPercentage } }
        pullRequest(number: 2) { ${item} isDraft merged mergedAt
          comments(first: 1) { nodes { ${comment} } }
          reviews(first: 1) { nodes { ${comment} state submittedAt
            comments(first: 1) { nodes { ${comment} } } } } }
        latestRelease { id databaseId tagName name description isDraft isPrerelease createdAt
          publishedAt url author { id login name } }
      `),
    );

    const web = `${fake.urls.web}/${NAME}`;
    const text = { body: "Text", createdAt: AT, authorAssociation: "NONE" };
    expect(data).toMatchObject({
      repository: {
        owner: { login: OWNER.login },
        url: web,
        visibility: "PUBLIC",
        defaultBranchRef: {
          prefix: "refs/heads/",
          target: {
            message: "Commit 2",
            history: { edges: [{}, { node: { message: "Commit 1" } }] },
          },
        },
        object: { text: "hello\n", isTruncated: false },
        issue: {
          body: "Broken",
          author: null,
          url: `${web}/issues/1`,
          stateReason: null,
          labels: { nodes: [{ name: "bug" }] },
          milestone: { title: "One", url: `${web}/milestone/1`, openIssueCount: 1 },
        },
        pullRequest: {
          state: "MERGED",
          mergedAt: AT,
          url: `${web}/pull/2`,
          author: { __typename: "Bot", login: "helper", url: `${fake.urls.web}/apps/helper` },
          comments: { nodes: [text] },
          reviews: { nodes: [{ ...text, submittedAt: AT, comments: { nodes: [text] } }] },
        },
        latestRelease: {
          tagName: "v1",
          name: "v1",
          url: `${web}/releases/tag/v1`,
          author: { login: OWNER.login },
        },
      },
    });
  });

  test("lists follow their order and filters", async () => {
    const at = (day: number) => `2026-11-0${day}T08:00:00Z`;
    fake.control.putContent({
      repository: NAME,
      items: [
        { title: "Old", author: "ann", createdAt: at(1), labels: ["bug"], updatedAt: at(5) },
        { title: "New", author: "bob", createdAt: at(3), comments: [{ author: "ann", body: "x" }] },
        { title: "Done", author: "ann", state: "closed", createdAt: at(2) },
      ],
      milestones: [
        { title: "Undated", createdAt: at(2) },
        { title: "Soon", createdAt: at(1), dueOn: at(9) },
        { title: "Past", createdAt: at(3), state: "closed", closedAt: at(4) },
      ],
      releases: [
        { tag: "v1", createdAt: at(1) },
        { tag: "v2", createdAt: at(2) },
      ],
    });
    const orders = `
      byComments: issues(first: 9, orderBy: {field: COMMENTS, direction: DESC}) { nodes { title } }
      byUpdate: issues(first: 9, filterBy: {states: OPEN}, orderBy: {field: UPDATED_AT, direction: ASC}) { nodes { title } }
      byAuthor: issues(first: 9, filterBy: {createdBy: "ANN", states: [OPEN]}) { nodes { title } }
      byLabel: issues(first: 9, labels: ["bug"]) { nodes { title } }
      byDue: milestones(first: 9, states: OPEN, orderBy: {field: DUE_DATE, direction: ASC}) { nodes { title } }
      byNumber: milestones(first: 9, orderBy: {field: NUMBER, direction: DESC}) { nodes { title } }
      changed: milestones(first: 1, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { title } }
      oldest: releases(first: 9, orderBy: {field: CREATED_AT, direction: ASC}) { nodes { tagName } }
      newest: releases(first: 9) { nodes { tagName } }`;
    const { repository } = (await dataOf(inRepository(orders))) as {
      repository: Record<string, { nodes: { title?: string; tagName?: string }[] }>;
    };
    const names = Object.fromEntries(
      Object.entries(repository).map(([key, { nodes }]) => [
        key,
        nodes.map(({ title, tagName }) => title ?? tagName),
      ]),
    );

    expect(names).toMatchObject({
      byAuthor: ["Old"],
      byLabel: ["Old"],
      byDue: ["Soon", "Undated"],
      byNumber: ["Past", "Soon", "Undated"],
      changed: ["Past"],
      oldest: ["v1", "v2"],
      newest: ["v2", "v1"],
    });
    expect(names.byComments?.[0]).toBe("New");
    expect(names.byUpdate).toEqual(["New", "Old"]);
  });

  test("one thing is found by number, hash or ID, and a missing one is an error", async () => {
    fake.control.putContent({ repository: NAME, commits: 1, files: { "docs/a.md": "hello\n" } });
    const oid = "ce013625030ba8dba906f756967f9e9ca394464a";
    const none = "0".repeat(40);
    const found = await dataOf(
      inRepository(`file: object(oid: "${oid}") { oid } none: object(oid: "${none}") { oid }`),
    );
    const missing = inRepository(`issue(number: 9) { id } pullRequest(number: 9) { id }
      tree: object(expression: "HEAD:docs") { oid }`);
    const { data, errors } = await ask(missing);

    expect(found).toEqual({ repository: { file: { oid }, none: null } });
    expect(data).toEqual({ repository: { issue: null, pullRequest: null, tree: null } });
    expect(errors?.map(({ type }) => type)).toEqual(["NOT_FOUND", "NOT_FOUND", undefined]);
    expect((await ask('{ node(id: "bm9uZQ") { id } }')).errors?.[0]?.type).toBe("NOT_FOUND");
  });

  test("a file of a commit has its mode, and says whether it is binary", async () => {
    fake.control.putContent({
      repository: NAME,
      commits: 1,
      files: { "a.md": "hello\n", "b.png": "\0x" },
      links: { "docs/link.md": "../a.md" },
    });
    const entry = "{ mode object { __typename ... on Blob { oid byteSize isBinary } } }";
    const files = (path: string) =>
      inRepository(
        `defaultBranchRef { target { ... on Commit { file(path: "${path}") ${entry} } } }`,
      );
    const read = async (path: string) => {
      const { repository } = (await dataOf(files(path))) as {
        repository: { defaultBranchRef: { target: { file: unknown } } };
      };
      return repository.defaultBranchRef.target.file;
    };

    expect(await read("a.md")).toEqual({
      mode: 0o100644,
      object: {
        __typename: "Blob",
        oid: "ce013625030ba8dba906f756967f9e9ca394464a",
        byteSize: 6,
        isBinary: false,
      },
    });
    expect(await read("b.png")).toMatchObject({ mode: 0o100644, object: { isBinary: true } });
    // The text of a link is where it leads to.
    expect(await read("docs/link.md")).toMatchObject({ mode: 0o120000, object: { byteSize: 7 } });
    expect(await read("none.md")).toBeNull();
    expect((await ask(files("docs"))).errors).toHaveLength(1);
  });

  test("a body that is not JSON is a wrong request, and the server goes on", async () => {
    const response = await fetch(new URL("/graphql", fake.urls.api), {
      method: "POST",
      headers: { authorization: `Bearer ${fake.installationToken()}` },
      body: "{",
    });

    expect(response.status).toBe(400);
    expect(await dataOf(inRepository("name"))).toEqual({ repository: { name: "first-app" } });
  });

  test("a push changes the head commit", async () => {
    const text = inRepository("defaultBranchRef { target { oid } }");
    fake.control.putContent({ repository: NAME, commits: 1 });
    const before = await dataOf(text);
    fake.control.push({ repository: NAME, files: { "a.md": "x" } });

    expect(await dataOf(text)).not.toEqual(before);
  });

  test("an empty repository has no branch", async () => {
    expect(
      await dataOf(inRepository('defaultBranchRef { name } object(expression: "HEAD:a") { oid }')),
    ).toEqual({ repository: { defaultBranchRef: null, object: null } });
  });

  test("a batch reads several repositories under their aliases", async () => {
    const parts = ["first-app", "second-app", "third-app"].map(
      (name, index) => `r${index}: repository(owner: "${OWNER.login}", name: "${name}") { name }`,
    );

    expect(await dataOf(`{ ${parts.join("\n")} }`)).toEqual({
      r0: { name: "first-app" },
      r1: { name: "second-app" },
      r2: { name: "third-app" },
    });
  });

  test("open issues leave out pull requests", async () => {
    fake.control.putContent({
      repository: NAME,
      items: [
        ...["a", "b"].map((title) => ({ title })),
        { title: "c", state: "closed" },
        ...["d", "e", "f"].map((title) => ({ title, kind: "pull" as const })),
      ],
    });

    expect(
      await dataOf(
        inRepository(
          "issues(states: OPEN, first: 1) { totalCount } pullRequests(states: [OPEN], first: 1) { totalCount }",
        ),
      ),
    ).toEqual({ repository: { issues: { totalCount: 2 }, pullRequests: { totalCount: 3 } } });
  });

  test("issues since a time come over several pages", async () => {
    fake.control.putContent({
      repository: NAME,
      items: [1, 2, 3, 4, 5].map((day) => ({
        title: `Day ${day}`,
        author: day === 5 ? null : "demo-contributor",
        createdAt: `2026-11-0${day}T00:00:00Z`,
      })),
    });
    const query = `query($owner: String!, $name: String!, $since: DateTime, $after: String) {
      repository(owner: $owner, name: $name) {
        issues(first: 2, after: $after, filterBy: { since: $since }, orderBy: { field: UPDATED_AT, direction: ASC }) {
          totalCount
          pageInfo { hasNextPage hasPreviousPage endCursor }
          nodes { number title state author { __typename login } }
        }
      }
    }`;
    interface Page {
      repository: {
        issues: { pageInfo: { endCursor: string }; nodes: { number: number }[] };
      };
    }
    const variables = { ...HERE, since: "2026-11-02T00:00:00Z" };
    const first = (await dataOf(query, variables)) as unknown as Page;
    const { endCursor } = first.repository.issues.pageInfo;
    const second = (await dataOf(query, { ...variables, after: endCursor })) as unknown as Page;

    expect(first.repository.issues).toMatchObject({
      totalCount: 4,
      pageInfo: { hasNextPage: true, hasPreviousPage: false },
      nodes: [
        { number: 2, author: { __typename: "User", login: "demo-contributor" } },
        { number: 3 },
      ],
    });
    expect(second.repository.issues).toMatchObject({
      pageInfo: { hasNextPage: false, hasPreviousPage: true },
      nodes: [{ number: 4 }, { number: 5, author: null, state: "OPEN" }],
    });
  });

  test("the owner's answer is the 60th comment, on the third page", async () => {
    fake.control.putContent({
      repository: NAME,
      items: [
        {
          title: "Long talk",
          comments: Array.from({ length: 61 }, (_, index) => ({
            author: index === 59 ? OWNER.login : `demo-person-${index}`,
          })),
        },
      ],
    });
    const query = `query($id: ID!, $after: String) {
      node(id: $id) { ... on Issue {
        comments(first: 20, after: $after) { totalCount pageInfo { endCursor hasNextPage } nodes { author { login } createdAt } }
      } }
    }`;
    const [issue] = (await (
      await fetch(new URL(`/repos/${NAME}/issues`, fake.urls.api))
    ).json()) as { node_id: string }[];
    interface Page {
      node: {
        comments: { pageInfo: { endCursor: string }; nodes: { author: { login: string } }[] };
      };
    }
    const pages: Page[] = [];
    for (let page = 0; page < 3; page += 1) {
      const after = pages.at(-1)?.node.comments.pageInfo.endCursor;
      pages.push((await dataOf(query, { id: issue?.node_id, after })) as unknown as Page);
    }

    expect(pages[2]?.node.comments.nodes[19]?.author.login).toBe(OWNER.login);
    expect(pages[2]?.node.comments).toMatchObject({
      totalCount: 61,
      pageInfo: { hasNextPage: true },
    });
  });

  test("reviews of one author, and the last event that ended a draft", async () => {
    fake.control.putContent({
      repository: NAME,
      items: [{ kind: "pull", title: "Change", draft: true, author: "renovate[bot]" }],
    });
    const change = { repository: NAME, number: 1 };
    fake.control.putItem({ ...change, draft: false });
    fake.control.advanceClock({ ms: 60_000 });
    fake.control.putItem({ ...change, draft: true });
    fake.control.advanceClock({ ms: 60_000 });
    fake.control.putItem({ ...change, draft: false });
    fake.control.addReview({ ...change, author: "other", state: "APPROVED" });
    fake.control.addReview({
      ...change,
      author: OWNER.login,
      state: "COMMENTED",
      at: "2026-12-03T10:05:00Z",
      comments: [{ author: OWNER.login, body: "Here" }],
    });
    const query = `query($owner: String!, $name: String!, $login: String!) {
      repository(owner: $owner, name: $name) { pullRequest(number: 1) {
        isDraft state merged author { __typename login }
        reviews(first: 20, author: $login) { totalCount nodes { state submittedAt comments(first: 5) { nodes { body } } } }
        timelineItems(last: 1, itemTypes: [READY_FOR_REVIEW_EVENT]) { nodes { __typename ... on ReadyForReviewEvent { createdAt } } }
      } }
    }`;

    expect(await dataOf(query, { ...HERE, login: OWNER.login })).toEqual({
      repository: {
        pullRequest: {
          isDraft: false,
          state: "OPEN",
          merged: false,
          author: { __typename: "Bot", login: "renovate" },
          reviews: {
            totalCount: 1,
            nodes: [
              {
                state: "COMMENTED",
                submittedAt: "2026-12-03T10:05:00Z",
                comments: { nodes: [{ body: "Here" }] },
              },
            ],
          },
          timelineItems: {
            nodes: [{ __typename: "ReadyForReviewEvent", createdAt: "2026-12-03T10:02:00Z" }],
          },
        },
      },
    });
  });

  test("an account that an import made up is a Mannequin, with an ID only if a query asks for its type", async () => {
    fake.control.putContent({
      repository: NAME,
      items: [{ title: "Moved", author: "mannequin-old" }],
    });
    const query = `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) { issue(number: 1) { author {
        __typename login ... on User { databaseId } ... on Bot { databaseId }
        ... on Mannequin { id }
      } } }
    }`;

    expect(await dataOf(query, HERE)).toEqual({
      repository: {
        issue: {
          author: {
            __typename: "Mannequin",
            login: "mannequin-old",
            id: expect.any(String) as string,
          },
        },
      },
    });
  });

  test("releases and milestones", async () => {
    fake.control.putContent({
      repository: NAME,
      releases: [{ tag: "v1" }, { tag: "v2", createdAt: "2026-11-01T00:00:00Z" }],
      milestones: [{ title: "Soon", dueOn: "2027-01-01T00:00:00Z" }],
      items: [
        { title: "a", milestone: 1 },
        { title: "b", milestone: 1, state: "closed" },
      ],
    });

    expect(
      await dataOf(
        inRepository(`latestRelease { tagName isPrerelease }
          releases(first: 5, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { tagName } }
          milestones(first: 5, states: OPEN) { nodes { title dueOn progressPercentage openIssueCount closedIssueCount } }`),
      ),
    ).toEqual({
      repository: {
        latestRelease: { tagName: "v2", isPrerelease: false },
        releases: { nodes: [{ tagName: "v2" }, { tagName: "v1" }] },
        milestones: {
          nodes: [
            {
              title: "Soon",
              dueOn: "2027-01-01T00:00:00Z",
              progressPercentage: 50,
              openIssueCount: 1,
              closedIssueCount: 1,
            },
          ],
        },
      },
    });
  });
});

describe("cost and limit", () => {
  const costOf = async (fields: string) =>
    (await dataOf(`{ ${fields} rateLimit { cost nodeCount } }`))?.rateLimit;

  test("the examples of GitHub's page have the documented cost and nodes", async () => {
    expect(
      await costOf(`viewer { login repositories(first: 100) { edges { node { id
        issues(first: 50) { edges { node { id labels(first: 60) { edges { node { id name } } } } } }
      } } } }`),
    ).toMatchObject({ cost: 51 });
    expect(
      await costOf(`viewer { repositories(first: 50) { edges { repository: node { name
        issues(first: 10) { totalCount edges { node { title } } }
      } } } }`),
    ).toMatchObject({ nodeCount: 550 });
  });

  test("is charged to the GraphQL limit, and not to that of REST", async () => {
    const response = await send({
      query: `{ viewer { repositories(first: 100) { nodes { issues(first: 100) { nodes { comments(first: 20) { totalCount } } } } } } rateLimit { cost used remaining limit } }`,
    });
    const limits = (await (
      await fetch(new URL("/rate_limit", fake.urls.api), {
        headers: { authorization: `Bearer ${fake.installationToken()}` },
      })
    ).json()) as { resources: Record<string, { used: number }> };

    // 1 + 100 + 10,000 requests.
    expect(response.headers.get("x-ratelimit-resource")).toBe("graphql");
    expect(response.headers.get("x-ratelimit-used")).toBe("101");
    expect(await response.json()).toMatchObject({
      data: { rateLimit: { cost: 101, used: 101, remaining: 4_899, limit: 5_000 } },
    });
    expect(limits.resources).toMatchObject({ core: { used: 0 }, graphql: { used: 101 } });
  });

  test("the smallest cost is 1", async () => {
    expect((await send({ query: "{ rateLimit { cost } }" })).headers.get("x-ratelimit-used")).toBe(
      "1",
    );
  });

  test("a used-up limit answers 200 with an error, as documented", async () => {
    fake.control.setRateLimit({ resource: "graphql", used: 5_000 });
    const response = await send({ query: "{ rateLimit { cost } }" });

    expect(response.status).toBe(200);
    expect(response.headers.get("x-ratelimit-remaining")).toBe("0");
    expect(await response.json()).toMatchObject({ errors: [{ type: "RATE_LIMITED" }] });
    expect((await fetch(new URL(`/repos/${NAME}`, fake.urls.api))).status).toBe(200);
  });

  test("a secondary limit answers 403 with retry-after", async () => {
    fake.control.startSecondaryLimit({ seconds: 60 });
    const response = await send({ query: "{ rateLimit { cost } }" });

    expect([response.status, response.headers.get("retry-after")]).toEqual([403, "60"]);
  });

  test("more than 500,000 nodes are refused", async () => {
    expect(
      await ask(`{ viewer { repositories(first: 100) { nodes { issues(first: 100) { nodes {
        comments(first: 100) { totalCount } } } } } } }`),
    ).toMatchObject({ errors: [{ type: "MAX_NODE_LIMIT_EXCEEDED" }] });
  });
});

describe("access", () => {
  test("an unknown or hidden repository is null, and the others still answer", async () => {
    fake.control.load({ repositories: [{ name: "open" }, { name: "secret", private: true }] });
    fake.control.updateInstallation({ id: INSTALLATION_ID, repositoryIds: [] });
    const result = await ask(`{
      a: repository(owner: "${OWNER.login}", name: "open") { name }
      b: repository(owner: "${OWNER.login}", name: "secret") { name }
      c: repository(owner: "${OWNER.login}", name: "missing") { name }
    }`);

    expect(result.data).toEqual({ a: { name: "open" }, b: null, c: null });
    expect(result.errors).toMatchObject([
      { type: "NOT_FOUND", path: ["b"] },
      { type: "NOT_FOUND", path: ["c"] },
    ]);
  });

  test("a renamed repository is found by its old name", async () => {
    const { id } = fake.control.state().repositories[0] ?? { id: 0 };
    fake.control.updateRepository({ id, name: "renamed" });

    expect(await dataOf(inRepository("name databaseId"))).toEqual({
      repository: { name: "renamed", databaseId: id },
    });
  });

  test("a private repository needs the permission of a part", async () => {
    fake.control.putRepository({ name: "secret", private: true });
    const token = fake.installationToken({ permissions: { metadata: "read", issues: "read" } });
    const response = await send(
      {
        query: inRepository(
          "name issues(first: 1) { totalCount } pullRequests(first: 1) { totalCount } defaultBranchRef { name }",
        ),
        variables: { ...HERE, name: "secret" },
      },
      { authorization: `Bearer ${token}` },
    );
    const { errors } = (await response.json()) as Result;

    expect(errors?.map(({ type, path }) => [type, path?.at(-1)])).toEqual([
      ["FORBIDDEN", "pullRequests"],
      ["FORBIDDEN", "defaultBranchRef"],
    ]);
  });

  test("a request without a token answers 401", async () => {
    const url = new URL("/graphql", fake.urls.api);
    const response = await fetch(url, { method: "POST", body: '{"query":"{ viewer { login } }"}' });

    expect(response.status).toBe(401);
  });
});

describe("the language", () => {
  test("directives, inline fragments, block strings and comments", async () => {
    const data = await dataOf(
      `query ($yes: Boolean!, $no: Boolean = false) { # a comment
        repository(owner: """${OWNER.login}""", name: "first\\u002Dapp") {
          name @include(if: $yes)
          description @skip(if: $yes)
          url @include(if: $no)
          ... { isFork }
          ... on Repository @include(if: $no) { isArchived }
          name
          owner { login }
          owner { __typename }
        }
      }`,
      { yes: true },
    );

    expect(data).toEqual({
      repository: {
        name: "first-app",
        isFork: false,
        owner: { login: OWNER.login, __typename: "User" },
      },
    });
  });

  test("operationName chooses the operation", async () => {
    const query = "query A { a: rateLimit { cost } } query B { b: rateLimit { cost } }";
    const chosen = (await (await send({ query, operationName: "B" })).json()) as Result;

    expect(chosen.data).toEqual({ b: { cost: 1 } });
    expect((await ask(query)).errors?.[0]?.message).toContain("operation name");
  });

  test("a wrong query is refused before it runs", async () => {
    const wrong: [string, string][] = [
      [inRepository("nothing"), "undefinedField"],
      [inRepository("name(x: 1)"), "argumentNotAccepted"],
      [inRepository("issue { id }"), "missingRequiredArguments"],
      [inRepository('issue(number: "1") { id }'), "argumentLiteralsIncompatible"],
      [
        inRepository("issues(first: 1, states: DONE) { totalCount }"),
        "argumentLiteralsIncompatible",
      ],
      [
        inRepository("issues(first: 1, filterBy: { x: 1 }) { totalCount }"),
        "argumentLiteralsIncompatible",
      ],
      [inRepository("name { x }"), "selectionMismatch"],
      [inRepository("owner"), "selectionMismatch"],
      [inRepository("...missing"), "useAndDefineFragment"],
      [inRepository("... on Nothing { id }"), "undefinedType"],
      [inRepository("issue(number: $n) { id }"), "variableNotDefined"],
      [inRepository("name @other"), "undefinedDirective"],
      ["mutation { addStar { id } }", "undefinedField"],
    ];
    for (const [query, code] of wrong) {
      expect({ query, code: await codeOf(query) }).toEqual({ query, code });
    }
  });

  test("a connection needs first or last, up to 100", async () => {
    const typeOf = async (args: string) =>
      (await ask(inRepository(`issues${args} { totalCount }`))).errors?.[0]?.type;

    expect(await typeOf("")).toBe("MISSING_PAGINATION_BOUNDARIES");
    expect(await typeOf("(first: 101)")).toBe("EXCESSIVE_PAGINATION");
    expect(await typeOf("(last: 0)")).toBe("EXCESSIVE_PAGINATION");
    expect(await typeOf('(first: 1, after: "x")')).toBe("INVALID_CURSOR_ARGUMENTS");
  });

  test("a wrong text or variable is an error", async () => {
    for (const query of ["{", "{ a ", "query Q( { a }", '{ a(b: "x) }', "{ a } }", "{ ? }", ""]) {
      expect((await ask(query)).errors?.[0]?.message).toBeTruthy();
    }
    expect((await ask(inRepository("name"), {})).errors?.[0]?.message).toContain("$owner");
    expect((await ask(inRepository("name"), { ...HERE, name: 5 })).errors?.[0]?.message).toContain(
      "$name",
    );
    expect((await send({ query: 5 })).status).toBe(400);
  });

  test("the last pages can be read backwards", async () => {
    fake.control.putContent({
      repository: NAME,
      items: ["a", "b", "c"].map((title) => ({ title, labels: [title] })),
    });

    expect(
      await dataOf(
        inRepository(
          "issues(last: 2) { pageInfo { hasNextPage hasPreviousPage } edges { node { title labels(first: 1) { nodes { name } } } } }",
        ),
      ),
    ).toMatchObject({
      repository: {
        issues: {
          pageInfo: { hasNextPage: false, hasPreviousPage: true },
          edges: [
            { node: { title: "b" } },
            { node: { title: "c", labels: { nodes: [{ name: "c" }] } } },
          ],
        },
      },
    });
  });
});

test("the log names the operation and the repository, without the text of the query", async () => {
  await send({
    query: `query Head { repository(owner: "${OWNER.login}", name: "first-app") { id } }`,
  });

  expect(fake.control.requests({ kind: "graphql" })).toMatchObject([
    { method: "POST", path: "/graphql", query: { operationName: "Head" }, repository: NAME },
  ]);
});
