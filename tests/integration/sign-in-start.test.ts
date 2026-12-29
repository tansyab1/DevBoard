import { createHash } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET as startRoute } from "@/app/auth/github/start/route";
import type * as ConfigModule from "@/platform/config";
import { expectContractResponse } from "@/tests/helpers/contract";
import { ATTEMPT, Browser, CALLBACK, locationOf, START } from "./support/sign-in";
import { APP_URL, captureLog, stubWebSettings } from "./support/web";

// The real one keeps the first configuration, but each test sets its own.
vi.mock("@/platform/config", async (importOriginal) => {
  const original = await importOriginal<typeof ConfigModule>();
  const getConfig: typeof original.getConfig = (name) => original.readConfig(name, process.env);
  return { ...original, getConfig };
});

const GITHUB = "https://github.test";
const CLIENT_ID = "client-of-the-start";
/** Where the button of the refusal page leads. */
const OTHER_ACCOUNT = `${START}?account=other`;
const PICKER = ["prompt", "select_account"];

let lines: Record<string, unknown>[];

beforeEach(() => {
  stubWebSettings();
  vi.stubEnv("GITHUB_WEB_URL", GITHUB);
  vi.stubEnv("GITHUB_CLIENT_ID", CLIENT_ID);
  lines = captureLog();
});

/** Starts a sign-in, and checks all that is the same for each start. */
async function start(address: string) {
  const browser = new Browser();
  const answer = await browser.get(startRoute, address);

  await expectContractResponse(answer.clone(), { method: "GET", path: START, status: 303 });
  const [state = "", verifier = ""] = browser.cookies.get(ATTEMPT)?.split(".") ?? [];
  expect(state).toMatch(/^[\w-]{43}$/);
  expect(verifier).toMatch(/^[\w-]{43}$/);
  expect(answer.headers.getSetCookie()).toEqual([
    `${ATTEMPT}=${state}.${verifier}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600; Secure`,
  ]);
  const location = locationOf(answer);
  expect(location).not.toContain(verifier);
  const { origin, pathname, searchParams } = new URL(location);
  expect(origin + pathname).toBe(`${GITHUB}/login/oauth/authorize`);
  /** Everything that the ordinary sign-in sends to GitHub, in its order. */
  const ordinary = [
    ["client_id", CLIENT_ID],
    ["redirect_uri", `${APP_URL}${CALLBACK}`],
    ["state", state],
    ["code_challenge", createHash("sha256").update(verifier).digest("base64url")],
    ["code_challenge_method", "S256"],
  ];
  return { location, sent: [...searchParams], ordinary };
}

describe("the start", () => {
  test("the start from the refusal page adds prompt=select_account, and state and PKCE stay", async () => {
    const { sent, ordinary } = await start(OTHER_ACCOUNT);

    expect(sent).toEqual([...ordinary, PICKER]);
  });

  test.each([
    "",
    "?account",
    "?account=",
    "?account=Other",
    "?account=other%20",
    "?account=select_account",
    "?account=other&account=other",
    "?account=other&account=mine",
    "?account=mine&account=other",
    "?Account=other",
    "?account[]=other",
    "?prompt=select_account",
    "?unknown=other",
  ])(
    "the ordinary start sends no prompt, also with an unknown or wrong value in its query: %j",
    async (query) => {
      const { sent, ordinary } = await start(`${START}${query}`);

      expect(sent).toEqual(ordinary);
    },
  );

  test.each([
    ["the ordinary start", START, []],
    ["the start from the refusal page", OTHER_ACCOUNT, [PICKER]],
    ["a wrong value", `${START}?account=planted`, []],
  ])("nothing from the query reaches the address of GitHub: %s", async (_case, address, added) => {
    const names = ["client_id", "redirect_uri", "state", "scope", "login", "prompt", "planted"];
    // Each one twice, with different values.
    const planted = [...names, "code_challenge", "code_challenge_method"].flatMap((name) => [
      `${name}=planted`,
      `${name}=${encodeURIComponent("https://planted.test")}`,
    ]);
    const separator = address.includes("?") ? "&" : "?";

    const { location, sent, ordinary } = await start(`${address}${separator}${planted.join("&")}`);

    expect(sent).toEqual([...ordinary, ...added]);
    expect(location).not.toContain("planted");
    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines)).not.toContain("planted");
  });
});
