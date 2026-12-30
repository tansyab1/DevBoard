import { sql } from "drizzle-orm";
import { expect, vi } from "vitest";
import { defineRoute } from "@/app/api/_route/define-route";
import { GET as callbackRoute } from "@/app/auth/github/callback/route";
import { GET as startRoute } from "@/app/auth/github/start/route";
import { readSessionToken } from "@/features/auth/domain/session";
import type { Database } from "@/platform/db";
import { noContent } from "@/platform/http/respond";
import { expectContractResponse } from "@/tests/helpers/contract";
import type { FakeGithub } from "@/tools/fake-github/server";
import { track } from "../../support/deletion-race";
import { APP_URL, newClient } from "./web";

const GITHUB_LIMIT_MS = 15_000;

export const START = "/auth/github/start";
export const CALLBACK = "/auth/github/callback";
export const ATTEMPT = "__Host-devboard_sign_in";
export const context = { params: Promise.resolve({}) };
const ownerRoute = defineRoute({ route: "/api/v1/github-connection", handler: () => noContent() });

export const locationOf = (answer: Response): string =>
  answer.headers.get("location") ?? "missing:";

/** Keeps cookies by name, and forgets one with a lifetime of 0. */
export class Browser {
  readonly cookies = new Map<string, string>();

  async get(
    route: typeof startRoute,
    address: string,
    further: Record<string, string> = {},
  ): Promise<Response> {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const headers = { ...newClient(), ...(cookie !== "" && { Cookie: cookie }), ...further };
    const answer = await route(new Request(new URL(address, APP_URL), { headers }), context);
    for (const line of answer.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
      if (line.includes("Max-Age=0")) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return answer;
  }

  /** Begins a sign-in, agrees at GitHub, and gives the address where GitHub sends the browser. */
  async begin(): Promise<URL> {
    const started = await this.get(startRoute, START);
    await expectContractResponse(started.clone(), { method: "GET", path: START, status: 303 });
    // This is the part of the browser, so it does not go through the wrapper.
    const agreed = await fetch(locationOf(started), { redirect: "manual" });
    return new URL(locationOf(agreed));
  }

  finish = (address: URL): Promise<Response> =>
    this.get(callbackRoute, `${address.pathname}${address.search}`);
  signIn = async (): Promise<Response> => this.finish(await this.begin());

  get token(): string | undefined {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    return readSessionToken(cookie, APP_URL);
  }
  /** What a sign-in that has just succeeded must have set, letter by letter. */
  get cookiesOfSuccess(): string[] {
    return [
      `${ATTEMPT}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`,
      `__Host-devboard_session=${this.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000; Secure`,
      "__Host-devboard_signed_out=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure",
    ];
  }
  /** What a route for the owner answers this browser. */
  status = async (): Promise<number> => (await this.get(ownerRoute, "/x")).status;
}

/**
 * A sign-in while GitHub never answers this kind of request. The time limit passes as soon as the fake has
 * the request, without waiting for it.
 */
export async function finishDuringHang(
  fake: FakeGithub,
  kind: string,
  browser: Browser,
): Promise<Response> {
  fake.control.addFault({ match: { kind }, effect: { type: "hang" } });
  const address = await browser.begin();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const answer = track(browser.finish(address));
    while (fake.control.requests({ kind }).length === 0 && !answer.hasEnded()) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    vi.advanceTimersByTime(GITHUB_LIMIT_MS);
    vi.useRealTimers();
    const end = await answer.settled;
    if (end.status === "rejected") throw end.reason;
    return end.value;
  } finally {
    vi.useRealTimers();
  }
}

/** Every row of the application and of the job queue, as text. */
export async function readEveryTable(owner: Database): Promise<unknown[]> {
  const { rows: tables } = await owner.execute<{ name: string }>(sql`
    select format('%I.%I', schemaname, tablename) as name from pg_tables
    where schemaname in ('public', 'pgboss')`);
  expect(tables.length).toBeGreaterThan(10);
  const contents: unknown[] = [];
  for (const { name } of tables) {
    contents.push((await owner.execute(sql`select t::text from ${sql.raw(name)} t`)).rows);
  }
  return contents;
}
