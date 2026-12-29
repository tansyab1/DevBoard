import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";

import { lintProject } from "../../tools/eslint-rules/testing/lint-project";

const ROOT = join(import.meta.dirname, "..", "..");
const LINT_TIMEOUT = 120_000;

/** Every feature of architecture §5, with the functions that other features may call. */
const PUBLIC: Record<string, Record<string, string[]>> = {
  auth: {},
  onboarding: {},
  portfolio: { "delete-app-data": ["deleteAppData"] },
  "app-detail": {},
  "repo-content": {
    "app-settings": ["applyAppSettings", "readAppSettings"],
    "store-documents": ["prepareDocuments", "storeDocuments"],
  },
  packages: { "refresh-versions": ["refreshPackageVersions"] },
  trends: { "queue-backfill": ["queueStarBackfill"], snapshot: ["writeSnapshot"] },
  inbox: { waiting: ["storeWaitingState"] },
  sync: {
    "change-interval": ["changeSyncInterval"],
    "queue-app": ["queueAppSync"],
    "start-run": ["startSyncRun"],
  },
  settings: {},
  usage: {
    "record-event": ["recordUsageEvent"],
    "record-freshness": ["recordFreshnessCheck"],
  },
};
const FEATURES = Object.keys(PUBLIC);

type Exports = Record<string, unknown>;
const indexPath = (feature: string) => `features/${feature}/application/index.ts`;
const portPath = (feature: string, port: string) =>
  `features/${feature}/application/ports/${port}.ts`;
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const load = async (path: string) => (await import(join(ROOT, path))) as Exports;
const specifiers = (code: string) =>
  [...code.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map(([, name]) => name);

describe("the public index of each feature", () => {
  test("every feature has an index", () => {
    for (const feature of FEATURES) expect(existsSync(join(ROOT, indexPath(feature)))).toBe(true);
    expect(readdirSync(join(ROOT, "features")).toSorted()).toEqual(FEATURES.toSorted());
  });

  test("no index imports from another feature", () => {
    for (const feature of FEATURES) {
      const ports = Object.keys(PUBLIC[feature] ?? {});
      expect(specifiers(read(indexPath(feature))).toSorted()).toEqual(
        ports.map((port) => `./ports/${port}`).toSorted(),
      );
    }
  });

  test.each(FEATURES)("%s offers the functions of its ports", async (feature) => {
    const names = Object.values(PUBLIC[feature] ?? {}).flat();
    const index = await load(indexPath(feature));
    for (const name of names) expect(index[name]).toBeTypeOf("function");
    if (names.length === 0) expect(Object.keys(index)).toEqual([]);
  });

  test("every port runs on the server only", () => {
    for (const [feature, ports] of Object.entries(PUBLIC)) {
      for (const port of Object.keys(ports)) {
        expect(specifiers(read(portPath(feature, port)))).toContain("server-only");
      }
    }
  });
});

/** Any use of the transaction fails the test, so a stub that writes or reads is found. */
const untouchable = new Proxy(
  {},
  {
    get: (_target, property) => {
      throw new Error(`A stub used the transaction: ${String(property)}`);
    },
  },
);
const APP = { appId: "app-1" };
const NOW = new Date("2026-12-24T00:00:00Z");

/** The answer of each stub says that nothing was done. */
const NEUTRAL: [feature: string, port: string, name: string, args: unknown[], answer: unknown][] = [
  ["portfolio", "delete-app-data", "deleteAppData", [untouchable, APP], false],
  ["repo-content", "app-settings", "applyAppSettings", [untouchable, APP], false],
  ["repo-content", "app-settings", "readAppSettings", [["app-1"]], new Map()],
  // It is no stub any more, so nobody calls it here.
  ["repo-content", "store-documents", "prepareDocuments", [], null],
  [
    "repo-content",
    "store-documents",
    "storeDocuments",
    [
      untouchable,
      { ...APP, documents: [{ path: "ROADMAP.md", blobSha: "0", byteSize: 1, source: "a" }] },
    ],
    0,
  ],
  ["packages", "refresh-versions", "refreshPackageVersions", [APP], 0],
  ["trends", "queue-backfill", "queueStarBackfill", [untouchable, APP], false],
  ["trends", "snapshot", "writeSnapshot", [untouchable, { ...APP, day: "2026-12-24" }], false],
  [
    "inbox",
    "waiting",
    "storeWaitingState",
    [
      untouchable,
      {
        ...APP,
        observations: [
          {
            kind: "issue",
            number: 1,
            readyAt: null,
            firstOwnerResponseAt: null,
            earlierItemsOfAuthor: [],
          },
        ],
      },
    ],
    0,
  ],
  ["sync", "change-interval", "changeSyncInterval", [untouchable, { minutes: 5 }], 0],
  ["sync", "queue-app", "queueAppSync", [untouchable, APP], false],
  ["sync", "start-run", "startSyncRun", [untouchable, { kind: "import", appIds: ["app-1"] }], null],
  ["usage", "record-event", "recordUsageEvent", [{ name: "session_started", fields: {} }], false],
  ["usage", "record-freshness", "recordFreshnessCheck", [{ now: NOW }], false],
];
/** A task that replaces a port removes its marker, and with it these tests of the stub. */
const LEFT = NEUTRAL.filter(([feature, port]) => {
  const path = join(ROOT, portPath(feature, port));
  return !existsSync(path) || readFileSync(path, "utf8").includes("@stub");
});

describe("a stub is neutral: it returns an empty result and stores nothing", () => {
  test("every function of a port has a case", () => {
    const listed = NEUTRAL.map(([feature, port, name]) => `${feature}/${port}/${name}`);
    const offered = Object.entries(PUBLIC).flatMap(([feature, ports]) =>
      Object.entries(ports).flatMap(([port, names]) => names.map((n) => `${feature}/${port}/${n}`)),
    );
    expect(listed.toSorted()).toEqual(offered.toSorted());
  });

  test.each(LEFT)("%s/%s: %s", async (feature, port, name, args, answer) => {
    const exported = await load(portPath(feature, port));
    const stub = exported[name] as (...values: unknown[]) => Promise<unknown>;
    await expect(stub(...args)).resolves.toEqual(answer);
  });
});

/**
 * Rules in the `domain` of a feature are not in its index, because `app/` and `worker/` may import
 * them and hand them to the use case of another feature. These are the callers of specs/tasks.md.
 */
const TARGETS = [
  "features/sync/domain/error-state.ts",
  "features/portfolio/domain/status.ts",
  "features/portfolio/application/list.ts",
  "features/app-detail/application/get-app.ts",
  "features/repo-content/domain/devboard-config.ts",
  "features/repo-content/application/index.ts",
  "platform/http/api-types.gen.ts",
];
const ERROR_STATE = "features/sync/domain/error-state";
const STATUS = "features/portfolio/domain/status";
const CONTRACT = "platform/http/api-types.gen";
const PLANNED: [name: string, from: string, to: string[]][] = [
  [
    "T-071 hands the error state to the overview query",
    "app/api/v1/apps/route.ts",
    [ERROR_STATE, "features/portfolio/application/list"],
  ],
  [
    "T-073 does the same for the page",
    "app/(owner)/page.tsx",
    [ERROR_STATE, "features/portfolio/application/list"],
  ],
  [
    "T-078 hands status and error state to the header query",
    "app/(owner)/apps/[owner]/[repo]/layout.tsx",
    [ERROR_STATE, STATUS, "features/app-detail/application/get-app"],
  ],
  [
    "T-071 reads .devboard.yml through the index",
    "features/portfolio/application/caller.ts",
    ["features/repo-content/application/index", CONTRACT],
  ],
  [
    "T-080 takes the status type from the contract",
    "features/repo-content/application/ports/app-settings.ts",
    ["features/repo-content/domain/devboard-config", CONTRACT],
  ],
];

describe("rules that another feature needs reach it through app/", () => {
  let findings: Map<string, string[]>;

  beforeAll(async () => {
    const importing = (targets: string[]) =>
      [
        ...targets.map((to, i) => `import { value as v${String(i)} } from "@/${to}";`),
        `\nexport const used = [${targets.map((_, i) => `v${String(i)}`).join(", ")}];\n`,
      ].join("\n");
    findings = await lintProject({
      ...Object.fromEntries(TARGETS.map((path) => [path, "export const value = 1;\n"])),
      ...Object.fromEntries(PLANNED.map(([, from, to]) => [from, importing(to)])),
      "features/portfolio/application/direct.ts": importing([ERROR_STATE]),
    });
  }, LINT_TIMEOUT);

  test.each(PLANNED)("%s", (_name, from) => {
    expect(findings.get(from)).toEqual([]);
  });

  test("control: a use case that imports the rule itself is refused", () => {
    expect(findings.get("features/portfolio/application/direct.ts")).toEqual([
      "boundaries/dependencies",
    ]);
  });
});
