import { sql } from "drizzle-orm";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import OwnerLayout from "@/app/(owner)/layout";
import * as onboarding from "@/app/(owner)/onboarding/page";
import OverviewPage, { generateMetadata } from "@/app/(owner)/page";
import * as account from "@/app/(owner)/settings/account/page";
import * as appearance from "@/app/(owner)/settings/appearance/page";
import * as apps from "@/app/(owner)/settings/apps/page";
import SettingsLayout from "@/app/(owner)/settings/layout";
import SettingsPage from "@/app/(owner)/settings/page";
import * as sync from "@/app/(owner)/settings/sync/page";
import { createSessionToken, sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import type { AppList } from "@/features/portfolio/ui/overview-table/app-list";
import { signInWithLock } from "@/platform/db/instance-lock";
import { logger } from "@/platform/logging";
import * as schema from "@/platform/db/schema";
import { createFactories } from "../factories";
import { insertRows, writeRows } from "../factories/write";
import { track } from "../support/deletion-race";
import { setupPostgres, type TestDatabase } from "./support/postgres";
import { APP_URL, newClient, OWNER, stubWebSettings } from "./support/web";

const { getWebDatabase, pageHeaders, readCookie } = vi.hoisted(() => ({
  getWebDatabase: vi.fn<() => Database>(),
  pageHeaders: vi.fn<() => Promise<Headers>>(),
  readCookie: vi.fn<(name: string) => { value: string } | undefined>(),
}));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
// Outside a request of Next.js there are none to read.
vi.mock("next/headers", () => ({
  headers: pageHeaders,
  cookies: () => Promise.resolve({ get: readCookie }),
}));

const TO_SIGN_IN = { digest: "NEXT_REDIRECT;replace;/sign-in;307;" };

const postgres = setupPostgres();
let database: TestDatabase;
let db: Database;

beforeEach(async () => {
  stubWebSettings();
  database = await postgres.createDatabase();
  db = database.app;
  getWebDatabase.mockReturnValue(db);
});

const signIn = () => signInWithLock(db, (tx) => createSession(tx, OWNER));

const from = (token?: string) => {
  const cookie = token && sessionCookie(token, APP_URL).split(";")[0];
  pageHeaders.mockResolvedValue(new Headers({ ...newClient(), ...(cookie && { cookie }) }));
};

/** The onboarding at `?step=`. */
const at = (step?: string | string[]) => ({
  searchParams: Promise.resolve(step === undefined ? {} : { step }),
});

/** Everything of this folder that Next.js renders for a request. */
const PARTS = [
  ["the layout", () => OwnerLayout({ children: "page" })],
  ["the overview", () => OverviewPage()],
  ["the metadata of the overview", () => generateMetadata()],
  ["the layout of the settings", () => SettingsLayout({ children: "page" })],
  ...Object.entries({ sync, apps, appearance, account }).flatMap(([name, page]) => [
    [`settings, ${name}`, () => page.default()] as const,
    [`the metadata of settings, ${name}`, () => page.generateMetadata()] as const,
  ]),
  ["the onboarding", () => onboarding.default(at("connect"))],
  ["the metadata of the onboarding", () => onboarding.generateMetadata(at("connect"))],
] as const;

describe.each(PARTS)("%s", (_, render) => {
  test("a page without a session leads to the sign-in page", async () => {
    from();
    await expect(render()).rejects.toMatchObject(TO_SIGN_IN);

    from(createSessionToken());
    await expect(render()).rejects.toMatchObject(TO_SIGN_IN);
  });

  test("the owner gets it", async () => {
    from(await signIn());

    await expect(render()).resolves.toBeDefined();
  });

  test("nothing of the shell is there before the check has ended", async () => {
    from(await signIn());
    const owner = database.owner;
    await owner.transaction(async (tx) => {
      // The check has to read this table, so it waits.
      await tx.execute(sql`lock table sessions in access exclusive mode`);
      const answer = track<unknown>(render());
      await expect
        .poll(async () => {
          const { rows } = await owner.execute(sql`
            select 1 from pg_locks where not granted and relation = 'sessions'::regclass`);
          return rows.length;
        })
        .toBe(1);

      expect(answer.hasEnded()).toBe(false);
      // Neither the cookie of the sidebar nor the time of the shell was read.
      expect(readCookie).not.toHaveBeenCalled();
    });
  });
});

test("the shell gets the time of the database", async () => {
  from(await signIn());

  const shell = JSON.stringify(await OwnerLayout({ children: "page" }));

  const [, serverTime = ""] = /"serverTime":"([^"]+)"/.exec(shell) ?? [];
  const { rows } = await db.execute<{ late: string }>(
    sql`select extract(epoch from now() - ${serverTime}::timestamptz) as late`,
  );
  expect(Number(rows[0]?.late)).toBeGreaterThanOrEqual(0);
  expect(Number(rows[0]?.late)).toBeLessThan(60);
});

describe("the steps of the onboarding", () => {
  /** What the step Connect gets from the server. */
  async function readConnect(step?: string | string[]) {
    from(await signIn());
    const page = JSON.stringify(await onboarding.default(at(step)));
    const [, status] = /"initial":(?:null|\{"status":"([a-z_]+)")/.exec(page) ?? [];
    return {
      hasStep: page.includes('"initial":'),
      status,
      isReturn: page.includes('"isReturn":true'),
    };
  }
  const store = (status: "connected" | "suspended") =>
    signInWithLock(db, (tx) => tx.insert(schema.githubConnection).values({ status }));

  test("Connect opens for no step and for an unknown one, and knows the way back from GitHub", async () => {
    const first = { hasStep: true, status: "not_installed", isReturn: false };
    expect(await readConnect()).toEqual(first);
    expect(await readConnect("elsewhere")).toEqual(first);
    expect(await readConnect(["scope", "import"])).toEqual(first);
    expect(await readConnect("connect")).toEqual({ ...first, isReturn: true });
  });

  test("the stored state comes with the page", async () => {
    await store("suspended");
    expect(await readConnect()).toMatchObject({ status: "suspended" });
  });

  test("Scope needs a connection, Import does not", async () => {
    await expect(readConnect("scope")).rejects.toMatchObject({
      digest: "NEXT_REDIRECT;replace;/onboarding;307;",
    });
    expect(await readConnect("import")).toMatchObject({ hasStep: false });

    await store("connected");
    expect(await readConnect("scope")).toMatchObject({ hasStep: false });
  });

  test("a state that cannot be read leaves the page to the browser", async () => {
    const token = await signIn();
    from(token);
    await database.owner.execute(sql`alter table github_connection rename to moved`);
    const log = vi.spyOn(logger, "error").mockImplementation(() => {});

    const page = JSON.stringify(await onboarding.default(at()));

    expect(page).toContain('"initial":null');
    expect(log).toHaveBeenCalledOnce();
  });

  test("each step has a title", async () => {
    from(await signIn());
    const titles = [];
    for (const step of [undefined, "scope", "import"])
      titles.push((await onboarding.generateMetadata(at(step))).title);
    expect(titles).toEqual([
      "Connect GitHub · Set up DevBoard",
      "Choose repositories · Set up DevBoard",
      "Import · Set up DevBoard",
    ]);
  });
});

describe("the apps of the overview", () => {
  const make = createFactories({ now: new Date() });

  /** What the page hands to the browser. */
  async function readList(): Promise<AppList | null> {
    from(await signIn());
    const page = (await OverviewPage()) as ReactElement<{
      children: ReactElement<{ initial: Promise<AppList | null> }>;
    }>;
    return page.props.children.props.initial;
  }

  test("every visible app comes in one page, with the time of the database", async () => {
    const apps = Array.from({ length: 201 }, () => make.app());
    const hidden = make.app({ visibility: "hidden" });
    await signInWithLock(db, (tx) => tx.update(schema.instanceState).set({ status: "active" }));
    await writeRows(db, (tx) => insertRows(tx, schema.apps, [...apps, hidden]));

    const list = await readList();

    expect(list?.apps).toHaveLength(201);
    expect(list?.apps.map(({ id }) => id)).not.toContain(hidden.id);
    expect(list?.refresh).toBeNull();
    expect(Math.abs(Date.parse(list?.serverTime ?? "") - Date.now())).toBeLessThan(60_000);
  });

  test("the active run of the owner comes with the apps that it syncs now", async () => {
    const [first, second] = [make.app(), make.app()];
    const run = make.syncRun({ trigger: "manual", status: "running", finishedAt: null });
    await signInWithLock(db, (tx) => tx.update(schema.instanceState).set({ status: "active" }));
    await writeRows(db, async (tx) => {
      await insertRows(tx, schema.apps, [first, second]);
      await insertRows(tx, schema.syncRuns, [run]);
      await insertRows(tx, schema.syncRunItems, [
        make.syncRunItem(run, first, { status: "running" }),
        make.syncRunItem(run, second, { status: "waiting" }),
      ]);
    });

    await expect(readList()).resolves.toMatchObject({
      refresh: { runId: run.id, appIds: [first.id] },
    });
  });

  test("a failure of the database is logged, and the browser gets no list", async () => {
    const logged = vi.spyOn(logger, "error").mockReturnValue(undefined);
    await database.owner.execute(sql`alter table apps rename to apps_away`);

    await expect(readList()).resolves.toBeNull();

    expect(logged).toHaveBeenCalledExactlyOnceWith(
      "the overview could not be read",
      {},
      expect.any(Error),
    );
  });
});

test("/settings sends a visitor to the sign-in page and the owner to the first settings", async () => {
  from();
  await expect(SettingsPage()).rejects.toMatchObject(TO_SIGN_IN);

  from(await signIn());
  await expect(SettingsPage()).rejects.toMatchObject({
    digest: "NEXT_REDIRECT;replace;/settings/sync;307;",
  });
});
