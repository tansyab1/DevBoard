import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page } from "@playwright/test";
import { githubControl } from "./github";
import { withSteadyNavigation } from "./navigation";
import type { RunningStack } from "./services";

const SESSION_COOKIE = "__Host-devboard_session";
/** After the last redirect. S0 and S0b are where a refused sign-in ends. */
const REFUSED = ["/sign-in", "/access-denied"];
const TOO_MANY = 429;
const AUTHORIZE_PATH = "/login/oauth/authorize";

/**
 * Signs this browser in as the owner, through DevBoard and the authorisation page of the fake GitHub.
 *
 * One sign-in is two of the ten requests a minute that an address has for the group `auth`, and all tests
 * share one address. If the limit is reached, this waits as long as the answer says, once.
 */
export async function signIn(page: Page, { appUrl }: Pick<RunningStack, "appUrl">): Promise<void> {
  const begin = () => page.goto(`${appUrl}/auth/github/start`);
  let answer = await begin();
  if (answer?.status() === TOO_MANY) {
    await page.waitForTimeout(Number(answer.headers()["retry-after"] ?? "60") * 1_000);
    answer = await begin();
  }
  const { pathname } = new URL(page.url());
  const cookies = await page.context().cookies(appUrl);
  const hasSession = cookies.some(({ name }) => name === SESSION_COOKIE);
  if (!hasSession || REFUSED.includes(pathname)) {
    throw new Error(`The sign-in ended at ${pathname} with ${answer?.status() ?? "no answer"}.`);
  }
}

/** Holds a session, so it lies in the private folder of the stack and never in the repository. */
export const ownerStateFile = ({ folder }: RunningStack): string =>
  join(folder, "owner-state.json");

/** A completed sign-in of the owner, in the authorize requests of its browser and of the fake GitHub. */
export interface OwnerSignIn {
  /** Sent by the browser. More than one only if its connection was cut and the navigation repeated. */
  readonly sent: number;
  /** Seen by the fake GitHub before this sign-in and after it. */
  readonly seenBefore: number;
  readonly seenAfter: number;
}
const signInsFile = ({ folder }: RunningStack): string => join(folder, "owner-sign-ins.jsonl");

/** Every completed sign-in behind the stored session, so one if all tests share it. */
export const ownerSignIns = (stack: RunningStack): OwnerSignIn[] =>
  readFileSync(signInsFile(stack), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as OwnerSignIn);

/** How often a browser has asked the fake GitHub for the consent of the owner. */
export const authorizeRequests = async ({ controlUrl }: RunningStack): Promise<number> =>
  (await githubControl(controlUrl).send<unknown[]>("requests", { kind: "authorize" })).length;

/** The stored session of the owner. The first call signs in, and all later ones reuse the result. */
export async function ownerState(browser: Browser, stack: RunningStack): Promise<string> {
  const file = ownerStateFile(stack);
  if (existsSync(file)) return file;
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const page = await context.newPage();
    let sent = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === AUTHORIZE_PATH) sent += 1;
    });
    const seenBefore = await authorizeRequests(stack);
    await signIn(withSteadyNavigation(page), stack);
    const done: OwnerSignIn = { sent, seenBefore, seenAfter: await authorizeRequests(stack) };
    appendFileSync(signInsFile(stack), `${JSON.stringify(done)}\n`);
    // Another process may read the file at the same time, so it appears complete.
    const unfinished = `${file}.${randomBytes(4).toString("hex")}`;
    await context.storageState({ path: unfinished });
    renameSync(unfinished, file);
  } finally {
    await context.close();
  }
  return file;
}

/** For a test that ends all sessions of the owner: the next test then signs in again. */
export function forgetOwnerState(stack: RunningStack): void {
  for (const file of [ownerStateFile(stack), signInsFile(stack)]) rmSync(file, { force: true });
}
