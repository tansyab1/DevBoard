import { defineRoute } from "@/app/api/_route/define-route";
import { GET as callbackRoute } from "@/app/auth/github/callback/route";
import { GET as startRoute } from "@/app/auth/github/start/route";
import { readSessionToken } from "@/features/auth/domain/session";
import { noContent } from "@/platform/http/respond";
import { expectContractResponse } from "@/tests/helpers/contract";
import { APP_URL, newClient } from "./web";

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

  async get(route: typeof startRoute, address: string): Promise<Response> {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const headers = { ...newClient(), ...(cookie !== "" && { Cookie: cookie }) };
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
  /** What a route for the owner answers this browser. */
  status = async (): Promise<number> => (await this.get(ownerRoute, "/x")).status;
}
