import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import OwnerLayout from "@/app/(owner)/layout";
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
import { signInWithLock } from "@/platform/db/instance-lock";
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

test("/settings sends a visitor to the sign-in page and the owner to the first settings", async () => {
  from();
  await expect(SettingsPage()).rejects.toMatchObject(TO_SIGN_IN);

  from(await signIn());
  await expect(SettingsPage()).rejects.toMatchObject({
    digest: "NEXT_REDIRECT;replace;/settings/sync;307;",
  });
});
