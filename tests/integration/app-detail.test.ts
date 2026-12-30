import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import AppLayout from "@/app/(owner)/apps/[owner]/[repo]/layout";
import AppOverviewPage from "@/app/(owner)/apps/[owner]/[repo]/(tabs)/page";
import * as slot from "@/app/(owner)/_slots/refresh-action";
import { getApp } from "@/features/app-detail/application/get-app";
import { createSessionToken, sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import * as repoContent from "@/features/repo-content/application";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { signInWithLock } from "@/platform/db/instance-lock";
import * as schema from "@/platform/db/schema";
import { logger } from "@/platform/logging";
import { type AppRow, createFactories } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { setupPostgres } from "./support/postgres";
import { APP_URL, captureLog, newClient, OWNER, OWNER_ID, stubWebSettings } from "./support/web";

const { getWebDatabase, pageHeaders } = vi.hoisted(() => ({
  getWebDatabase: vi.fn<() => Database>(),
  pageHeaders: vi.fn<() => Promise<Headers>>(),
}));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
vi.mock("next/headers", () => ({ headers: pageHeaders }));
// There is no router outside Next.js.
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRouter: () => ({}),
}));
vi.mock("@/app/(owner)/_slots/refresh-action", { spy: true });
vi.mock("@/features/repo-content/application", { spy: true });

const TO_SIGN_IN = { digest: "NEXT_REDIRECT;replace;/sign-in;307;" };
const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";
const HOUR = 3_600_000;

const postgres = setupPostgres();
let db: Database;
let owner: Database;
let make: ReturnType<typeof createFactories>;
let lines: Record<string, unknown>[];
let now: Date;
const ago = (duration: number) => new Date(now.getTime() - duration);

beforeEach(async () => {
  stubWebSettings();
  lines = captureLog();
  const log = logger.child({});
  vi.spyOn(logger, "error").mockImplementation((...line) => log.error(...line));
  const database = await postgres.createDatabase();
  [db, owner] = [database.app, database.owner];
  getWebDatabase.mockReturnValue(db);
  const [clock] = await db
    .select({ now: sql`now()`.mapWith(schema.apps.lastSyncedAt) })
    .from(schema.instanceState);
  now = clock?.now ?? new Date(Number.NaN);
  make = createFactories({ now });
  await signInOwner(db, make.ownerProfile({ githubUserId: OWNER_ID }));
  come(await signInWithLock(db, (tx) => createSession(tx, OWNER)));
});

function come(token?: string) {
  const cookie = token && sessionCookie(token, APP_URL).split(";")[0];
  pageHeaders.mockResolvedValue(new Headers({ ...newClient(), ...(cookie && { cookie }) }));
}
const store = (...apps: AppRow[]) => writeRows(db, (tx) => insertRows(tx, schema.apps, apps));
const storeApp = async (values: Parameters<typeof make.app>[0] = {}) => {
  const app = make.app({ ownerLogin: "Octo-Labs", name: "Trail.Notes", ...values });
  await store(app);
  return app;
};

const layoutOf = (address: string) => {
  const [name = "", repo = ""] = address.split("/");
  const params = Promise.resolve({ owner: name, repo });
  return AppLayout({ params, children: "the tabs" });
};
/** The HTML of the layout, as the browser gets it, and what was thrown for it. */
async function open(address = "octo-labs/trail.notes") {
  const thrown: unknown[] = [];
  const page = await layoutOf(address);
  const withShell = (children: ReactNode) =>
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ServerClockProvider, { serverTime: now.toISOString() }, children),
    );
  const stream = await renderToReadableStream(withShell(page), {
    onError: (error) => {
      thrown.push(error);
      return "failed";
    },
  });
  await stream.allReady;
  const html = await new Response(stream).text();
  const text = html
    .replaceAll(/<(script|template)\b.*?<\/\1>/gs, "")
    .replaceAll(/<[^>]+>/g, "")
    .replaceAll("&#x27;", "'");
  return { html, text, thrown };
}
const heading = ({ html }: { html: string }) => /<h1[^>]*>([^<]*)</.exec(html)?.[1];

describe("the address", () => {
  test.each(["Octo-Labs/Trail.Notes", "octo-labs/trail.notes", "OCTO-LABS/TRAIL.NOTES"])(
    "upper and lower case lead to the same page: %s",
    async (address) => {
      await storeApp();
      await store(make.app({ ownerLogin: "octo-labs", name: "trail-notes" }));

      const page = await open(address);

      expect(page.thrown).toEqual([]);
      expect(heading(page)).toBe("Trail.Notes");
      expect(page.text).toContain("the tabs");
    },
  );

  test.each([
    ["an app that never was", "octo-labs/nothing"],
    ["another owner", "somebody/trail.notes"],
    ["a sign with a meaning in a pattern", "octo-labs/trail_notes"],
    ["any sign", "octo-labs/%"],
    ["an encoded address", "octo-labs/trail%2Enotes"],
    ["a sign that PostgreSQL refuses", "octo-labs/a\0b"],
    ["a sign that has a lower case in ASCII", "octo-labs/trail.no\u212A"],
    ["a very long text", `octo-labs/${"a".repeat(100_000)}`],
    ["a quote", "octo-labs/' or true --"],
    ["nothing", ""],
  ])("no app is there: %s", async (_name, address) => {
    await storeApp();
    const { thrown, html } = await open(address);
    expect(thrown).toMatchObject([{ digest: NOT_FOUND }]);
    expect(html).not.toContain("<h1");
    expect(lines).toEqual([]);
  });

  test("a hidden app and one that is gone say the same, and nothing of the app", async () => {
    const app = await storeApp({ description: "marker-text" });
    await db
      .update(schema.apps)
      .set({ visibility: "hidden", hiddenAt: now })
      .where(eq(schema.apps.id, app.id));
    const hidden = await open();
    await db.delete(schema.apps).where(eq(schema.apps.id, app.id));
    const gone = await open();

    expect(hidden.thrown).toMatchObject([{ digest: NOT_FOUND }]);
    expect(gone.thrown).toMatchObject([{ digest: NOT_FOUND }]);
    expect(hidden.html).toBe(gone.html);
    expect(hidden.html).not.toContain("marker-text");
  });

  test("a renamed repository has only its new address", async () => {
    const app = await storeApp();
    await db.update(schema.apps).set({ name: "new-name" }).where(eq(schema.apps.id, app.id));
    expect(heading(await open("octo-labs/new-name"))).toBe("new-name");
    expect((await open()).thrown).toMatchObject([{ digest: NOT_FOUND }]);
  });

  test("an app that is hidden or purged between the two reads is not there", async () => {
    const app = await storeApp();
    const readListedApp = vi.fn(() => Promise.resolve(null));
    const address = { owner: "octo-labs", name: "trail.notes" };
    expect(await getApp(address, { db, readListedApp })).toEqual({ state: "unknown" });
    expect(readListedApp).toHaveBeenCalledExactlyOnceWith(app.id);
  });

  test("a hidden app is told apart for the page that offers to unhide it", async () => {
    const { id } = await storeApp({ visibility: "hidden" });
    const readListedApp = vi.fn();
    const address = { owner: "octo-labs", name: "trail.notes" };
    expect(await getApp(address, { db, readListedApp })).toEqual({
      ...{ state: "hidden", id, owner: "Octo-Labs", name: "Trail.Notes" },
    });
    expect(readListedApp).not.toHaveBeenCalled();
  });
});

describe("without a session", () => {
  test.each([
    ["an app", "octo-labs/trail.notes"],
    ["no app", "octo-labs/nothing"],
  ])("the address of %s leads to the sign-in page, before any app is read", async (_n, address) => {
    await storeApp();
    for (const token of [undefined, createSessionToken()]) {
      come(token);
      const query = vi.spyOn(Client.prototype, "query");
      await expect(layoutOf(address)).rejects.toMatchObject(TO_SIGN_IN);
      expect(JSON.stringify(query.mock.calls.map(([call]) => call))).not.toContain('"apps"');
      query.mockRestore();
      const params = Promise.resolve({ owner: "octo-labs", repo: "trail.notes" });
      await expect(AppOverviewPage({ params })).rejects.toMatchObject(TO_SIGN_IN);
    }
  });
});

describe("the header", () => {
  test("shows what is stored of the app, and the links and status that the overview shows", async () => {
    const app = await storeApp({
      ...{ description: "Notes of hikes", topics: ["hiking"], stars: 12, forks: 0, licence: "MIT" },
      ...{ homepageUrl: "https://trail.example", isPrivate: false, isArchived: true },
      ...{ lastCommitAt: ago(23 * HOUR), lastSyncedAt: ago(HOUR / 20) },
    });
    await writeRows(db, (tx) =>
      insertRows(tx, schema.packages, [
        make.package(app, { name: "@octo/trail", latestVersion: "2.1.0", lookupStatus: "found" }),
        make.package(app, {
          ...{ registry: "pypi", name: "trail", latestVersion: "1.0", lookupStatus: "failed" },
        }),
      ]),
    );

    const { text } = await open();

    for (const part of [
      ...["Notes of hikes", "Archived", "Derived", "12 stars", "0 forks", "Licence: MIT", "hiking"],
      ...["Last commit 23 h ago · ", "Synced 3 min ago", "Repository (opens GitHub)"],
      "Live site (opens external site)",
      "npm @octo/trail 2.1.0 (opens external site)",
      // The version of a lookup that failed can be an old one.
      "PyPI trail (opens external site)",
    ])
      expect(text).toContain(part);
  });

  test("the settings of .devboard.yml count, also for the label of a package", async () => {
    const app = await storeApp();
    await writeRows(db, (tx) =>
      insertRows(tx, schema.packages, [
        make.package(app, { name: "trail", latestVersion: "3.0.0", lookupStatus: "found" }),
      ]),
    );
    const url = "https://www.npmjs.com/package/trail";
    vi.mocked(repoContent.readAppSettings).mockResolvedValue(
      new Map([[app.id, { status: "idea", links: [{ type: "package", label: "Mine", url }] }]]),
    );

    const { text } = await open();

    expect(text).toContain("set in .devboard.yml");
    expect(text).toContain("npm Mine 3.0.0 (opens external site)");
  });

  test("the version is the one that was found for this app, not for another one", async () => {
    const other = await storeApp({ name: "other" });
    const app = await storeApp({ isPrivate: false });
    const packageOf = (owner: AppRow, latestVersion: string | null) =>
      make.package(owner, { name: "trail", latestVersion, lookupStatus: "found" });
    await writeRows(db, (tx) =>
      insertRows(tx, schema.packages, [packageOf(other, "9.9.9"), packageOf(app, "2.1.0")]),
    );

    const { text } = await open();

    expect(text).toContain("npm trail 2.1.0 (opens external site)");
  });

  test("fixed number of queries", async () => {
    const app = await storeApp();
    const query = vi.spyOn(Client.prototype, "query");
    const count = async () => {
      query.mockClear();
      expect((await open()).thrown).toEqual([]);
      return query.mock.calls.length;
    };
    await count();
    const few = await count();
    await store(...Array.from({ length: 199 }, () => make.app()));
    await writeRows(db, (tx) =>
      insertRows(
        tx,
        schema.packages,
        Array.from({ length: 20 }, () => make.package(app)),
      ),
    );

    expect(few).toBeGreaterThan(0);
    expect(await count()).toBe(few);
    // Only the settings of this app are read.
    for (const [ids] of vi.mocked(repoContent.readAppSettings).mock.calls)
      expect(ids).toEqual([app.id]);
  });

  test("the header shows the slot refresh-action", async () => {
    vi.mocked(slot.RefreshAction).mockImplementation(({ app, isRetry }) =>
      createElement("button", {}, isRetry ? "retry-slot" : `refresh-slot ${JSON.stringify(app)}`),
    );
    const app = await storeApp({ lastErrorCode: "github_error", consecutiveFailures: 1 });

    const { text } = await open();

    const shown = JSON.stringify({ id: app.id, name: "Trail.Notes", owner: "Octo-Labs" });
    expect(text.replaceAll("&quot;", '"')).toContain(`refresh-slot ${shown}`);
    expect(text).toContain("GitHub returned an error.retry-slot");
  });

  test.each([1, 3])(
    "a failed sync says that GitHub returned an error, without a number, after %i in a row",
    async (consecutiveFailures) => {
      await storeApp({ lastErrorCode: "github_error", consecutiveFailures });
      const { text } = await open();
      expect(text).toContain("Last sync failed: GitHub returned an error.");
      expect(text).not.toMatch(/\b50\d\b/);
      // R-036: one failure is not yet the sync error state.
      expect(text.includes("Sync failed")).toBe(consecutiveFailures === 3);
    },
  );

  test("a long partial outage gives its own reason", async () => {
    await storeApp({ lastSyncedAt: ago(3 * HOUR) });
    await writeRows(db, (tx) =>
      insertRows(tx, schema.syncPauses, [{ kind: "outage_partial", startedAt: ago(2 * HOUR) }]),
    );
    expect((await open()).text).toContain("Last sync failed: GitHub isn't responding.");
  });

  test("after a sync that worked, no failure shows", async () => {
    await storeApp({ lastErrorCode: null, consecutiveFailures: 0 });
    expect((await open()).text).not.toContain("failed");
  });

  test("a database that fails gives the failure of the page, and the log names no app", async () => {
    await storeApp();
    await owner.execute(sql`alter table packages rename to away`);

    const { text, thrown, html } = await open("octo-labs/Trail.Notes");

    expect(thrown).toEqual([]);
    expect(text).toContain(
      "Couldn't load octo-labs/Trail.Notes. Your data is safe — this is a display error.",
    );
    expect(text).toContain("Retry");
    expect(text).toContain("Go to overview");
    expect(html).not.toContain("<h1");
    expect(lines).toMatchObject([{ level: "error", msg: "an app could not be read" }]);
    expect(JSON.stringify(lines)).not.toMatch(/trail/i);
  });
});
