import { vi } from "vitest";
import { checkOwner, type CheckedOwner, type OwnerAccount } from "@/features/auth/domain/session";
import { createLogger, logger } from "@/platform/logging";
import { guardOutput } from "@/platform/logging/console-guard";

/** A configuration of `web`, for routes with real guards. One proxy, so that a test has its own address. */
export const APP_URL = "https://devboard.test";
export const OWNER_ID = 4711;
/** An account that is the owner, as if `OWNER_GITHUB_ID` had its ID. */
export function asOwner(account: OwnerAccount): CheckedOwner {
  const owner = checkOwner(account, account.githubUserId);
  if (!owner) throw new Error("The check of the owner refuses its own ID.");
  return owner;
}
/** The account of `OWNER_GITHUB_ID`. */
export const OWNER = asOwner({
  githubUserId: OWNER_ID,
  login: "some-owner",
  displayName: null,
  avatarUrl: null,
});
const SETTINGS = {
  DEVBOARD_ENV: "test",
  APP_URL,
  DATABASE_URL: "postgres://user@db.test/devboard",
  OWNER_GITHUB_ID: String(OWNER_ID),
  GITHUB_APP_ID: "1",
  GITHUB_APP_SLUG: "devboard-test",
  GITHUB_CLIENT_ID: "fake",
  GITHUB_CLIENT_SECRET: "fake",
  TRUSTED_PROXY_HOPS: "1",
};

export function stubWebSettings(): void {
  for (const [name, value] of Object.entries(SETTINGS)) vi.stubEnv(name, value);
}

let clients = 0;

/** The header of a client that no other request used, so that no test meets a rate limit. */
export function newClient(): Record<string, string> {
  clients += 1;
  return { "X-Forwarded-For": `198.51.${clients >> 8}.${clients & 0xff}` };
}

/** Collects the log lines of requests. */
export function captureLog(): Record<string, unknown>[] {
  const lines: Record<string, unknown>[] = [];
  const capture = createLogger((line) => {
    lines.push(JSON.parse(line) as Record<string, unknown>);
  });
  vi.spyOn(logger, "child").mockImplementation((fields) => capture.child(fields));
  return lines;
}

/** Sends an error through the guard of the console, and as a rejection that nobody handled. */
export function printAsNextDoes(error: unknown): void {
  const saved = { ...globalThis.console };
  // The listeners of the test run stay as they are.
  const on = vi.spyOn(process, "on").mockReturnThis();
  const remove = vi.spyOn(process, "removeAllListeners").mockReturnThis();
  try {
    guardOutput(logger.child({}), { exitOnCrash: false });
    globalThis.console.error("⨯", error);
    const handlers = new Map(on.mock.calls as unknown as [string, (reason: unknown) => void][]);
    handlers.get("unhandledRejection")?.(error);
  } finally {
    Object.assign(globalThis.console, saved);
    on.mockRestore();
    remove.mockRestore();
  }
}
