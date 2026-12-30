import { sql } from "drizzle-orm";
import { Client } from "pg";
import { type ComponentProps, createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import * as overview from "@/app/(owner)/apps/[owner]/[repo]/(tabs)/page";
import * as community from "@/app/(owner)/apps/[owner]/[repo]/(tabs)/community/page";
import * as releases from "@/app/(owner)/apps/[owner]/[repo]/(tabs)/releases/page";
import * as trends from "@/app/(owner)/apps/[owner]/[repo]/(tabs)/trends/page";
import { Community } from "@/app/(owner)/apps/[owner]/[repo]/_slots/community";
import { Journeys } from "@/app/(owner)/apps/[owner]/[repo]/_slots/journeys";
import { Packages } from "@/app/(owner)/apps/[owner]/[repo]/_slots/packages";
import { Releases } from "@/app/(owner)/apps/[owner]/[repo]/_slots/releases";
import { ResponseTime } from "@/app/(owner)/apps/[owner]/[repo]/_slots/response-time";
import { Roadmap } from "@/app/(owner)/apps/[owner]/[repo]/_slots/roadmap";
import { Stage } from "@/app/(owner)/apps/[owner]/[repo]/_slots/stage";
import { Trends } from "@/app/(owner)/apps/[owner]/[repo]/_slots/trends";
import { createSessionToken, sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { signInWithLock } from "@/platform/db/instance-lock";
import * as schema from "@/platform/db/schema";
import { logger } from "@/platform/logging";
import { createFactories } from "@/tests/factories";
import { insertRows, signInOwner, writeRows } from "@/tests/factories/write";
import { setupPostgres } from "./support/postgres";
import { APP_URL, captureLog, newClient, OWNER, OWNER_ID, stubWebSettings } from "./support/web";

const { getWebDatabase, pageHeaders, answers } = vi.hoisted(() => ({
  /** What `cache()` keeps for one page. */
  answers: [] as { readonly call: readonly unknown[]; readonly answer: unknown }[],
  getWebDatabase: vi.fn<() => Database>(),
  pageHeaders: vi.fn<() => Promise<Headers>>(),
}));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
// Outside a server render of Next.js, `cache()` keeps nothing. This one compares as React does.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  cache:
    (read: (...values: unknown[]) => unknown) =>
    (...values: unknown[]) => {
      const call = [read, ...values];
      const known = answers.find(
        (kept) =>
          kept.call.length === call.length &&
          kept.call.every((value, index) => Object.is(value, call[index])),
      );
      if (known) return known.answer;
      const answer = read(...values);
      answers.push({ call, answer });
      return answer;
    },
}));
vi.mock("next/headers", () => ({ headers: pageHeaders }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  // There is no router outside Next.js.
  useRouter: () => ({}),
}));
vi.mock("@/app/(owner)/apps/[owner]/[repo]/_slots/community", { spy: true });
vi.mock("@/app/(owner)/apps/[owner]/[repo]/_slots/journeys", { spy: true });
vi.mock("@/app/(owner)/apps/[owner]/[repo]/_slots/packages", { spy: true });
vi.mock("@/app/(owner)/apps/[owner]/[repo]/_slots/releases", { spy: true });
vi.mock("@/app/(owner)/apps/[owner]/[repo]/_slots/response-time", { spy: true });
vi.mock("@/app/(owner)/apps/[owner]/[repo]/_slots/roadmap", { spy: true });
vi.mock("@/app/(owner)/apps/[owner]/[repo]/_slots/stage", { spy: true });
vi.mock("@/app/(owner)/apps/[owner]/[repo]/_slots/trends", { spy: true });

const PAGES = { overview, releases, community, trends };
const TABS = [
  ["overview", [Roadmap, Stage, Packages, Journeys]],
  ["releases", [Releases]],
  ["community", [Community, ResponseTime]],
  ["trends", [Trends]],
] as const;
const FAILURES = [
  ["overview", Roadmap, "Couldn't load the roadmap."],
  ["overview", Journeys, "Couldn't load the user journeys."],
  ["overview", Stage, "Couldn't load the workflow stage."],
  ["overview", Packages, "Couldn't load the packages."],
  ["releases", Releases, "Couldn't load releases."],
  ["community", Community, "Couldn't load community activity."],
  ["community", ResponseTime, "Couldn't load the response time."],
  ["trends", Trends, "Couldn't load the Trends history."],
] as const;
type IntlProps = ComponentProps<typeof IntlProvider>;
type Tab = keyof typeof PAGES;

const TO_SIGN_IN = { digest: "NEXT_REDIRECT;replace;/sign-in;307;" };
const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";

const postgres = setupPostgres();
let db: Database;
let owner: Database;
let make: ReturnType<typeof createFactories>;
let lines: Record<string, unknown>[];

beforeEach(async () => {
  answers.length = 0;
  stubWebSettings();
  lines = captureLog();
  const log = logger.child({});
  vi.spyOn(logger, "error").mockImplementation((...line) => log.error(...line));
  const database = await postgres.createDatabase();
  [db, owner] = [database.app, database.owner];
  getWebDatabase.mockReturnValue(db);
  make = createFactories({ now: new Date() });
  await signInOwner(db, make.ownerProfile({ githubUserId: OWNER_ID }));
  come(await signInWithLock(db, (tx) => createSession(tx, OWNER)));
  for (const [, slots] of TABS) for (const slot of slots) vi.mocked(slot).mockReset();
});

function come(token?: string) {
  const cookie = token && sessionCookie(token, APP_URL).split(";")[0];
  pageHeaders.mockResolvedValue(new Headers({ ...newClient(), ...(cookie && { cookie }) }));
}
const storeApp = async (values: Parameters<typeof make.app>[0] = {}) => {
  const app = make.app({ ownerLogin: "Octo-Labs", name: "Trail.Notes", ...values });
  await writeRows(db, (tx) => insertRows(tx, schema.apps, [app]));
  return app;
};
const propsOf = (address: string) => {
  const [name = "", repo = ""] = address.split("/");
  return { params: Promise.resolve({ owner: name, repo }) };
};

/** What the browser gets of a tab, and what was thrown for it. */
async function open(tab: Tab, address = "octo-labs/trail.notes") {
  answers.length = 0;
  const thrown: unknown[] = [];
  const page = await PAGES[tab].default(propsOf(address));
  const { appDetail, common } = CATALOGUE;
  const inShell = (children: ReactNode) =>
    createElement(IntlProvider, { messages: { appDetail, common } } as IntlProps, children);
  const stream = await renderToReadableStream(inShell(page), {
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

describe.each(TABS)("the tab %s", (tab, slots) => {
  test("gives each slot the app, and shows what it gives", async () => {
    const { id } = await storeApp();
    slots.forEach((slot, index) => vi.mocked(slot).mockResolvedValue(`slot ${index}`));

    const { text, thrown } = await open(tab, "OCTO-labs/trail.NOTES");

    expect(thrown).toEqual([]);
    slots.forEach((slot, index) => {
      expect(text).toContain(`slot ${index}`);
      expect(slot).toHaveBeenCalledExactlyOnceWith({
        app: { id, owner: "Octo-Labs", name: "Trail.Notes" },
      });
    });
  });

  test("one query reads the app for the title and all parts of a page", async () => {
    await storeApp();
    for (const slot of slots) vi.mocked(slot).mockResolvedValue("there");
    const query = vi.spyOn(Client.prototype, "query");
    await open(tab);
    await PAGES[tab].generateMetadata(propsOf("octo-labs/trail.notes"));
    const asked = query.mock.calls.filter(([call]) =>
      JSON.stringify(call).includes('from \\"apps'),
    );
    query.mockRestore();
    expect(asked).toHaveLength(1);
  });

  test("a hidden app and one that never was say the same, and no slot is asked", async () => {
    await storeApp({ visibility: "hidden" });
    const pages = await Promise.all([open(tab), open(tab, "octo-labs/nothing"), open(tab, "a/%")]);

    for (const { thrown, html } of pages) {
      expect(new Set(thrown.map((error) => (error as { digest: string }).digest))).toEqual(
        new Set([NOT_FOUND]),
      );
      expect(html.toLowerCase()).not.toContain("trail");
    }
    for (const slot of slots) expect(slot).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
  });

  test("without a session it leads to the sign-in page, before any app is read", async () => {
    await storeApp();
    come(createSessionToken());
    const query = vi.spyOn(Client.prototype, "query");
    await expect(PAGES[tab].default(propsOf("octo-labs/trail.notes"))).rejects.toMatchObject(
      TO_SIGN_IN,
    );
    await expect(
      PAGES[tab].generateMetadata(propsOf("octo-labs/trail.notes")),
    ).rejects.toMatchObject(TO_SIGN_IN);
    expect(JSON.stringify(query.mock.calls.map(([call]) => call))).not.toContain('"apps"');
    query.mockRestore();
  });

  test("its title names the app and the tab, but nothing of a hidden app", async () => {
    await storeApp();
    await storeApp({ name: "secret", visibility: "hidden" });
    const { generateMetadata } = PAGES[tab];
    const name = CATALOGUE.appDetail.tabs[tab];
    expect(await generateMetadata(propsOf("octo-labs/trail.notes"))).toEqual({
      title: `Trail.Notes · ${name}`,
    });
    expect(await generateMetadata(propsOf("octo-labs/secret"))).toEqual({});
    expect(await generateMetadata(propsOf("octo-labs/nothing"))).toEqual({});
  });
});

test.each(FAILURES)("%s: a slot that fails says so in its place only", async (tab, slot, text) => {
  await storeApp();
  const all = TABS.find(([name]) => name === tab)?.[1] ?? [];
  for (const each of all) vi.mocked(each).mockResolvedValue("it is there. ");
  vi.mocked(slot).mockRejectedValue(new Error("no table of Trail.Notes"));

  const page = await open(tab);

  expect(page.thrown).toEqual([]);
  expect(page.text).toContain(`${text}Retry`);
  expect(page.text.split("it is there.")).toHaveLength(all.length);
  expect(lines).toMatchObject([{ level: "error", msg: "a part of an app could not be read" }]);
  expect(JSON.stringify(lines)).not.toMatch(/trail/i);
});

test("a database that fails gives the failure of each part, and no title", async () => {
  await storeApp();
  await owner.execute(sql`alter table apps rename to away`);
  const { text, thrown } = await open("releases");
  expect(thrown).toEqual([]);
  expect(text).toContain("Couldn't load releases.Retry");
  expect(await releases.generateMetadata(propsOf("octo-labs/trail.notes"))).toEqual({});
});
