import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Overview, StoredApp } from "@/features/portfolio/application/list";
import { readAppSettings, type AppSettings } from "@/features/repo-content/application";
import { readOverview } from "@/features/portfolio/infrastructure/overview";
import type { components } from "@/platform/http/api-types.gen";
import { expectContractResponse } from "@/tests/helpers/contract";
import { stubWebSettings } from "@/tests/integration/support/web";
import { GET } from "./route";

vi.mock("@/platform/db", () => ({ getWebDatabase: () => ({}) }));
vi.mock("@/app/api/_route/guards/owner", () => ({ checkOwner: () => Promise.resolve() }));
vi.mock("@/features/portfolio/infrastructure/overview", () => ({ readOverview: vi.fn() }));
vi.mock("@/features/repo-content/application", () => ({ readAppSettings: vi.fn() }));

const NOW = new Date("2026-12-23T06:00:00Z");
const DAY = 24 * 60 * 60 * 1_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

const PULL = {
  kind: "pull_request",
  number: 42,
  url: "https://github.com/octo/app/pull/42",
  isDraft: false,
  isCommunity: true,
  openedAt: ago(10),
  readyAt: null,
  firstOwnerResponseAt: null,
} as const;
const APP: StoredApp = {
  id: "app-1",
  ownerLogin: "octo",
  name: "app",
  description: null,
  topics: [],
  isPrivate: false,
  isArchived: false,
  homepageUrl: null,
  openIssues: 1,
  commits: 9,
  lastCommitAt: ago(1),
  isSyncing: false,
  workflowStage: null,
  latestRelease: { tag: "v1", publishedAt: ago(200), url: "https://github.com/octo/app" },
  unansweredItems: [PULL],
  packages: [],
  visibility: "visible",
  consecutiveFailures: 0,
  lastErrorCode: null,
  lastSyncedAt: NOW,
};
const OUTAGE = { kind: "outage_partial", startedAt: ago(0.1), endedAt: null } as const;

const store = (app: Partial<StoredApp>, longPartialOutage: Overview["longPartialOutage"] = null) =>
  vi.mocked(readOverview).mockResolvedValue({
    serverTime: NOW,
    longPartialOutage,
    apps: [
      { ...APP, id: "other", unansweredItems: [] },
      { ...APP, ...app },
    ],
  });
const configure = (settings: Partial<AppSettings>) =>
  vi
    .mocked(readAppSettings)
    .mockResolvedValue(new Map([["app-1", { status: null, links: [], ...settings }]]));

const ask = (appId = "app-1") =>
  GET(new Request(`https://devboard.test/api/v1/apps/${appId}/attention`), {
    params: Promise.resolve({ appId }),
  });
async function breakdown(): Promise<components["schemas"]["AttentionBreakdown"]> {
  const answer = await ask();
  const { data } = (await answer.clone().json()) as { data: never };
  await expectContractResponse(answer, {
    method: "GET",
    path: "/api/v1/apps/{appId}/attention",
    status: 200,
  });
  return data;
}

beforeEach(() => {
  stubWebSettings();
  vi.mocked(readAppSettings).mockResolvedValue(new Map());
});

describe("GET /api/v1/apps/{appId}/attention", () => {
  test("gives one line per rule, and their points add up to the score", async () => {
    store({ consecutiveFailures: 3, lastErrorCode: "github_unavailable" });
    configure({ status: "maintained" });

    const { score, isArchived, lines } = await breakdown();

    expect({ score, isArchived }).toEqual({ score: 11, isArchived: false });
    expect(lines.map(({ rule, points }) => [rule, points])).toEqual([
      ["pr_waiting_over_7_days", 5],
      ["sync_error", 4],
      ["release_overdue", 2],
    ]);
    expect(lines[0]).toEqual({
      rule: "pr_waiting_over_7_days",
      points: 5,
      itemKind: "pull_request",
      itemNumber: 42,
      waitingSince: ago(10).toISOString(),
      url: PULL.url,
    });
  });

  test("the time of the answer is the one that the facts were read at", async () => {
    store({});

    expect(await (await ask()).json()).toMatchObject({ meta: { serverTime: NOW.toISOString() } });
  });

  test("an archived app has no lines", async () => {
    store({ isArchived: true });

    expect(await breakdown()).toEqual({ score: 0, isArchived: true, lines: [] });
  });

  test("the status of .devboard.yml goes before the derived one", async () => {
    store({ consecutiveFailures: 3, lastErrorCode: "timeout" });
    configure({ status: "archived" });

    expect(await breakdown()).toEqual({ score: 0, isArchived: true, lines: [] });
    expect(readAppSettings).toHaveBeenLastCalledWith(["app-1"]);
  });

  test("a long partial outage counts as a sync error", async () => {
    store({ unansweredItems: [], latestRelease: null, lastSyncedAt: ago(1) }, OUTAGE);

    expect((await breakdown()).lines.map(({ rule }) => rule)).toEqual(["sync_error"]);
  });

  test("an app that is unknown or hidden is not found", async () => {
    store({});

    const answer = await ask("app-2");

    expect(readOverview).toHaveBeenCalledWith(expect.anything(), "visible");
    await expectContractResponse(answer, {
      method: "GET",
      path: "/api/v1/apps/{appId}/attention",
      status: 404,
    });
  });
});
