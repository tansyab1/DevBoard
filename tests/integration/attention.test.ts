import { beforeEach, expect, test, vi } from "vitest";
import { GET as explain } from "@/app/api/v1/apps/[appId]/attention/route";
import { GET as list } from "@/app/api/v1/apps/route";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { readAppSettings } from "@/features/repo-content/application";
import type { Database } from "@/platform/db";
import type * as DatabaseModule from "@/platform/db";
import { signInWithLock } from "@/platform/db/instance-lock";
import * as schema from "@/platform/db/schema";
import type { components } from "@/platform/http/api-types.gen";
import { createFactories, type AppRow } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { expectContractResponse } from "@/tests/helpers/contract";
import { setupPostgres } from "./support/postgres";
import { APP_URL, newClient, OWNER, OWNER_ID, stubWebSettings } from "./support/web";

const { getWebDatabase } = vi.hoisted(() => ({ getWebDatabase: vi.fn<() => Database>() }));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
vi.mock("@/features/repo-content/application", { spy: true });

type App = components["schemas"]["App"];
type Breakdown = components["schemas"]["AttentionBreakdown"];

const PATH = "/api/v1/apps";
/** The ID of an app that does not exist. */
const NO_APP = "00000000-0000-4000-8000-000000000000";
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const postgres = setupPostgres();
const now = new Date();
/** Far from every limit of a rule, so the clock of the database may differ a little. */
const ago = (duration: number) => new Date(now.getTime() - duration);
const make = createFactories({ now });
let db: Database;
let cookie: string;

beforeEach(async () => {
  stubWebSettings();
  db = (await postgres.createDatabase()).app;
  getWebDatabase.mockReturnValue(db);
  await signInOwner(db, make.ownerProfile({ githubUserId: OWNER_ID }));
  const token = await signInWithLock(db, (tx) => createSession(tx, OWNER));
  cookie = sessionCookie(token, APP_URL).split(";")[0] ?? "";
});

const requestTo = (path: string, headers: Record<string, string>) =>
  new Request(new URL(path, APP_URL), { headers: { ...newClient(), ...headers } });

async function openList(): Promise<App[]> {
  const answer = await list(requestTo(PATH, { Cookie: cookie }), { params: Promise.resolve({}) });
  return ((await answer.json()) as { data: App[] }).data;
}
/** The answer, after a check against the contract. */
async function ask(
  appId: string,
  status: number,
  headers: Record<string, string> = { Cookie: cookie },
): Promise<unknown> {
  const answer = await explain(requestTo(`${PATH}/${appId}/attention`, headers), {
    params: Promise.resolve({ appId }),
  });
  const body: unknown = await answer.clone().json();
  await expectContractResponse(answer, {
    method: "GET",
    path: `${PATH}/{appId}/attention`,
    status,
  });
  return body;
}

const waiting = (app: AppRow, kind: "issue" | "pull_request", waited: number) =>
  make.activityItem(app, { kind, openedAt: ago(waited) });

test("the breakdown and the list give the same score", async () => {
  const busy = make.app({ name: "busy" });
  const failing = make.app({ name: "failing", consecutiveFailures: 3, lastErrorCode: "timeout" });
  const archived = make.app({ name: "archived" });
  const cut = make.app({ name: "cut", lastSyncedAt: ago(3 * HOUR) });
  await writeRows(db, async (tx) => {
    await insertRows(tx, schema.apps, [busy, failing, archived, cut]);
    await insertRows(tx, schema.activityItems, [
      waiting(busy, "pull_request", 10 * DAY),
      waiting(busy, "issue", 3 * DAY),
      waiting(failing, "issue", HOUR),
      waiting(archived, "issue", 3 * DAY),
    ]);
    await insertRows(tx, schema.syncPauses, [
      { kind: "outage_partial", startedAt: ago(2 * HOUR), endedAt: ago(HOUR) },
    ]);
  });
  vi.mocked(readAppSettings).mockResolvedValue(
    new Map([[archived.id, { status: "archived", links: [] }]]),
  );

  const apps = await openList();
  const breakdowns = new Map<string, Breakdown>();
  for (const { id, name } of apps) {
    breakdowns.set(name, ((await ask(id, 200)) as { data: Breakdown }).data);
  }

  const scores = apps.map(({ name, attention }) => [name, attention.score]);
  expect(scores).toEqual([
    ["busy", 8],
    ["failing", 5],
    ["cut", 4],
    ["archived", 0],
  ]);
  for (const [name, score] of scores) {
    const { lines, ...breakdown } = breakdowns.get(String(name)) as Breakdown;
    expect(breakdown).toEqual({ score, isArchived: name === "archived" });
    expect(lines.reduce((sum, { points }) => sum + points, 0)).toBe(score);
  }
});

test("a hidden, an unknown and a malformed ID give 404", async () => {
  const hidden = make.app({ visibility: "hidden" });
  await writeRows(db, (tx) => insertRows(tx, schema.apps, [hidden]));

  for (const id of [hidden.id, NO_APP, "not-a-uuid"]) {
    expect(await ask(id, 404)).toMatchObject({ code: "not_found" });
  }
});

test("no session gives 401", async () => {
  const app = make.app();
  await writeRows(db, (tx) => insertRows(tx, schema.apps, [app]));

  expect(await ask(app.id, 401, {})).toMatchObject({ code: "unauthenticated" });
});
