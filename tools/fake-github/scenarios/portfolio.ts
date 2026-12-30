/**
 * Portfolios of 50, 100 and 200 apps, and the first of them with a partial outage. A larger one
 * begins with the apps of the smaller. The first app has the numbers of R-024 and R-025.
 */
import { pick, randomOf } from "../failures";
import {
  base,
  before,
  dayBefore,
  type ContentInput,
  type ItemInput,
  type RepositoryInput,
  type Scenario,
  type StarsInput,
} from "./data";

const FIRST_ID = 700_001;
const ADJECTIVES =
  "amber brisk calm dusty early fabled gentle hollow ivory jolly keen lunar mellow nimble opal plain quiet rustic silver tidal".split(
    " ",
  );
const NOUNS =
  "anchor beacon canvas ledger ember ferry garden harbor kettle lantern meadow notebook orchard pebble quarry ribbon signal".split(
    " ",
  );
const LANGUAGES = ["TypeScript", "Python", "Go", "Rust", null];
const TOPICS = ["cli", "dashboard", "library", "self-hosted", "game", "notes"];
const PURPOSES = [
  "keeps shopping lists in sync",
  "draws maps of small gardens",
  "plans train trips",
  "sorts photos by colour",
  "tracks books and loans",
];
const PROBLEMS = [
  "Export fails with an empty list",
  "Dark theme has a white flash",
  "Add a shortcut for search",
  "Wrong plural in the summary",
  "Crash when the disk is full",
  "Document the configuration file",
];
const CHANGES = [
  "Fix the export",
  "Add a German translation",
  "Update dependencies",
  "Speed up start",
];
const PEOPLE = Array.from({ length: 40 }, (_, index) => `demo-person-${index + 1}`);

export const ROADMAP = `# Roadmap

## Now
- [x] Import of old data
- [ ] Offline mode

## Next
- [ ] Shared lists

## Later
- Plugins
`;
export const PRD = `# Product requirements

## User journeys

| ID | Persona | Journey | Priority |
|---|---|---|---|
| J1 | New user | Creates the first list | Must |
| J2 | Regular user | Shares a list with a friend | Should |

## Release plan

| Release | Content |
|---|---|
| 1.0 | Lists |
| 1.1 | Sharing |
`;

const nameOf = (index: number): string => {
  const round = Math.floor(index / ADJECTIVES.length);
  const [first, second] = [
    ADJECTIVES[index % ADJECTIVES.length],
    NOUNS[(index + round) % NOUNS.length],
  ];
  return `${first}-${second}`;
};

/** A whole number from 0 up to `limit`, without it, that depends on the app and the purpose. */
const draw = (index: number, purpose: string, limit: number): number =>
  Math.floor(randomOf("portfolio", index, purpose) * limit);

interface App {
  readonly repository: RepositoryInput;
  readonly content: ContentInput;
  readonly stars: StarsInput;
}

function itemsOf(at: number, index: number, age: number): readonly ItemInput[] {
  const count = draw(index, "items", 13);
  return Array.from({ length: count }, (_, position): ItemInput => {
    const isPull = randomOf(index, "pull", position) < 0.35;
    const isClosed = randomOf(index, "closed", position) < 0.4;
    // Older items have lower numbers.
    const days = Math.max(1, Math.floor(((count - position) / (count + 1)) * Math.min(age, 120)));
    const isAnswered = randomOf(index, "answered", position) < 0.4;
    return {
      kind: isPull ? "pull" : "issue",
      title: pick(isPull ? CHANGES : PROBLEMS, index, "title", position),
      body: "Steps and details.",
      author: pick([...PEOPLE.slice(0, 12), "renovate-demo[bot]"], index, "author", position),
      state: isClosed ? (isPull ? "merged" : "closed") : "open",
      draft: isPull && !isClosed && randomOf(index, "draft", position) < 0.2,
      createdAt: before(at, days),
      ...(isClosed && { closedAt: before(at, days - 1) }),
      labels: isPull ? [] : [pick(["bug", "idea", "question"], index, "label", position)],
      comments: isAnswered
        ? [{ author: "demo-owner", body: "Thanks!", at: before(at, days, -5) }]
        : [],
    };
  });
}

function appOf(at: number, index: number): App {
  const name = nameOf(index);
  const age = 60 + draw(index, "age", 1_400);
  const quiet = Math.min(age - 1, draw(index, "quiet", 10) === 0 ? 400 : draw(index, "pushed", 45));
  const isPrivate = index % 7 === 3;
  const id = FIRST_ID + index;
  const days = Object.fromEntries(
    Array.from({ length: draw(index, "stars", 30) }, (_, position) => [
      dayBefore(at, draw(index, `star day ${position}`, age - 1)),
      1 + draw(index, `star count ${position}`, 6),
    ]),
  );
  const releases = draw(index, "releases", 5);
  return {
    repository: {
      id,
      name,
      description:
        index % 11 === 5 ? null : `A small app that ${pick(PURPOSES, index, "purpose")}.`,
      private: isPrivate,
      fork: index % 17 === 9,
      archived: index % 19 === 12,
      language: pick(LANGUAGES, index, "language"),
      topics: TOPICS.filter((topic) => randomOf(index, "topic", topic) < 0.3),
      homepage: index % 4 === 1 ? `https://${name}.example.com` : null,
      forks: draw(index, "forks", 20),
      watchers: draw(index, "watchers", 12),
      createdAt: before(at, age),
      updatedAt: before(at, quiet),
      pushedAt: before(at, quiet),
    },
    content: {
      repository: id,
      commits: 1 + draw(index, "commits", 600),
      items: [...itemsOf(at, index, age)],
      releases: Array.from({ length: releases }, (_, position) => ({
        tag: `v1.${position}.0`,
        body: `Changes of 1.${position}.`,
        createdAt: before(at, Math.floor((age * (releases - position)) / (releases + 1))),
      })),
      milestones:
        index % 3 === 0
          ? [{ title: "Next version", dueOn: before(at, -30), createdAt: before(at, 20) }]
          : [],
      contributors: PEOPLE.slice(0, 1 + draw(index, "contributors", 25)).map((login, rank) => ({
        login,
        contributions: 100 - 2 * rank,
      })),
      files: {
        ...(index % 2 === 0 && { "ROADMAP.md": ROADMAP }),
        ...(index % 5 === 0 && { "docs/product/prd.md": PRD }),
        ...(index % 4 === 0 && {
          "package.json": JSON.stringify({ name, private: index % 8 === 4 || undefined }),
        }),
        "README.md": `# ${name}\n`,
      },
    },
    stars: { repository: id, days },
  };
}

/** 7 open issues, 3 open pull requests, 23 contributors, 120 stars, all sources of a roadmap. */
function showcase(at: number): App {
  const { repository, content } = appOf(at, 0);
  const people = PEOPLE.slice(0, 23);
  const stars = Object.fromEntries(
    Array.from({ length: 40 }, (_, position) => [dayBefore(at, 1 + position * 7), 3]),
  );
  return {
    repository: {
      ...repository,
      description: "Shows every part of an app.",
      createdAt: before(at, 500),
      updatedAt: before(at, 0, 2),
      pushedAt: before(at, 0, 2),
    },
    content: {
      ...content,
      items: [
        ...PROBLEMS.slice(0, 4).map((title, position): ItemInput => ({
          title,
          author: people[position] ?? null,
          state: "closed",
          createdAt: before(at, 90 - position),
          closedAt: before(at, 80 - position),
          milestone: position < 3 ? 1 : null,
        })),
        ...Array.from({ length: 7 }, (_, position): ItemInput => ({
          title: `${pick(PROBLEMS, "showcase", position)} (${position + 1})`,
          author: position === 6 ? null : (people[position + 4] ?? null),
          createdAt: before(at, 20 - 2 * position),
          labels: ["bug"],
          milestone: position === 0 ? 1 : null,
        })),
        ...CHANGES.slice(0, 3).map((title, position): ItemInput => ({
          kind: "pull",
          title,
          author: people[position + 12] ?? null,
          createdAt: before(at, 6 - position),
          draft: position === 2,
        })),
      ],
      releases: [
        { tag: "v1.0.0", createdAt: before(at, 200), body: "First version." },
        { tag: "v1.1.0", createdAt: before(at, 30), body: "## New\n\n- Sharing\n- Search" },
        { tag: "v2.0.0-beta.1", createdAt: before(at, 5), prerelease: true, body: "Try it." },
      ],
      milestones: [
        {
          title: "Version 2",
          description: "Offline mode",
          dueOn: before(at, -40),
          createdAt: before(at, 100),
          updatedAt: before(at, 20),
        },
      ],
      contributors: people.map((login, rank) => ({ login, contributions: 230 - 10 * rank })),
      files: {
        "ROADMAP.md": ROADMAP,
        "docs/roadmap.md": ROADMAP,
        "docs/product/roadmap.md": ROADMAP,
        "docs/product/prd.md": PRD,
        "package.json": JSON.stringify({ name: "demo-showcase" }),
        "pyproject.toml": '[project]\nname = "demo-showcase"\n',
      },
    },
    stars: { repository: FIRST_ID, days: stars },
  };
}

export function portfolio(at: number, size: number): Scenario {
  const apps = Array.from({ length: size }, (_, index) =>
    index === 0 ? showcase(at) : appOf(at, index),
  );
  return {
    ...base(),
    repositories: apps.map(({ repository }) => repository),
    contents: apps.map(({ content }) => content),
    stars: apps.map(({ stars }) => stars),
    packages: [
      { registry: "npm", name: "demo-showcase", versions: ["1.0.0", "1.1.0"] },
      { registry: "pypi", name: "demo-showcase", versions: ["1.0", "1.1"] },
      { registry: "npm", name: nameOf(8), versions: ["0.3.1"] },
    ],
  };
}

/** The apps of `portfolio-50`, while every list of issues answers `502`. Load it after an import. */
export const partialOutage = (at: number): Scenario => ({
  ...portfolio(at, 50),
  failures: [{ match: { kind: "issue_list" }, effects: { type: "answer", status: 502 } }],
});
