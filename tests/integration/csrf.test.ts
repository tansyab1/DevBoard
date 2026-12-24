import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { defineRoute } from "@/app/api/_route/define-route";
import { sessionCookie } from "@/features/auth/domain/session";
import { createSession } from "@/features/auth/infrastructure/sessions";
import type * as DatabaseModule from "@/platform/db";
import type { Database } from "@/platform/db";
import { signInWithLock } from "@/platform/db/instance-lock";
import { ownerProfile } from "@/platform/db/schema";
import { noContent } from "@/platform/http/respond";
import { expectContractResponse } from "@/tests/helpers/contract";
import { setupPostgres } from "./support/postgres";
import { APP_URL, captureLog, newClient, OWNER_ID, stubWebSettings } from "./support/web";

const { getWebDatabase, recordSecurityEvent } = vi.hoisted(() => ({
  getWebDatabase: vi.fn<() => Database>(),
  recordSecurityEvent: vi.fn(),
}));
vi.mock("@/platform/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getWebDatabase,
}));
vi.mock("@/platform/logging/security-events", () => ({ recordSecurityEvent }));

const PATH = "/api/v1/usage-events";
const context = { params: Promise.resolve({}) };
const handler = vi.fn(() => noContent());
const route = defineRoute({ route: PATH, body: z.strictObject({ event: z.string() }), handler });

const postgres = setupPostgres();
let cookie: string;

beforeEach(async () => {
  stubWebSettings();
  captureLog();
  handler.mockClear();
  recordSecurityEvent.mockClear();
  const { app: db } = await postgres.createDatabase();
  getWebDatabase.mockReturnValue(db);
  await db.insert(ownerProfile).values({ githubUserId: OWNER_ID, login: "some-owner" });
  const token = await signInWithLock(db, (tx) => createSession(tx));
  cookie = sessionCookie(token, APP_URL).split(";")[0] ?? "";
});

type Sent = Record<string, string>;

function change(sent: Sent, { method = "POST", body = '{"event":"a"}' } = {}): Promise<Response> {
  const headers = { ...newClient(), Cookie: cookie, "Content-Type": "application/json", ...sent };
  return route(new Request(new URL(PATH, APP_URL), { method, headers, body }), context);
}

describe("Cross-site requests", () => {
  const FORM = { "Content-Type": "application/x-www-form-urlencoded" };

  test.each<[string, Sent, number]>([
    ["`Sec-Fetch-Site: same-origin`", { "Sec-Fetch-Site": "same-origin" }, 204],
    ["`Sec-Fetch-Site: cross-site`", { "Sec-Fetch-Site": "cross-site" }, 403],
    ["no `Sec-Fetch-Site`, `Origin` equal to `APP_URL`", { Origin: APP_URL }, 204],
    ["no `Sec-Fetch-Site`, another `Origin`", { Origin: "https://other.test" }, 403],
    ["neither header", {}, 403],
    ["same-origin with a form body", { "Sec-Fetch-Site": "same-origin", ...FORM }, 415],
  ])("%s", async (_row, sent, status) => {
    const answer = await change(sent);

    await expectContractResponse(answer, { method: "POST", path: PATH, status });
    expect(handler).toHaveBeenCalledTimes(status === 204 ? 1 : 0);
    expect(recordSecurityEvent).toHaveBeenCalledTimes(status === 403 ? 1 : 0);
  });
});

test.each<[string, Sent]>([
  [
    "a cross-site request with the right Origin",
    { "Sec-Fetch-Site": "cross-site", Origin: APP_URL },
  ],
  ["a request of a neighbour site", { "Sec-Fetch-Site": "same-site" }],
  ["a request from the address bar", { "Sec-Fetch-Site": "none" }],
  ["an opaque Origin", { Origin: "null" }],
  ["several values", { "Sec-Fetch-Site": "same-origin, cross-site" }],
  ["upper case", { "Sec-Fetch-Site": "SAME-ORIGIN" }],
  ["another port", { Origin: `${APP_URL}:8443` }],
  ["another scheme", { Origin: APP_URL.replace("https", "http") }],
])("%s gets 403", async (_case, sent) => {
  expect((await change(sent)).status).toBe(403);
  expect(handler).not.toHaveBeenCalled();
});

test.each(["PUT", "PATCH", "DELETE"])("%s is checked too", async (method) => {
  expect((await change({}, { method })).status).toBe(403);
  expect((await change({ "Sec-Fetch-Site": "same-origin" }, { method })).status).toBe(204);
});

test("without a cookie: 403 from another site, and 401 from the same origin", async () => {
  cookie = "";

  expect((await change({ "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
  expect((await change({ "Sec-Fetch-Site": "same-origin" })).status).toBe(401);
  expect(handler).not.toHaveBeenCalled();
});

test("a read needs no CSRF headers", async () => {
  const read = defineRoute({ route: PATH, handler });
  const headers = { ...newClient(), Cookie: cookie };

  expect((await read(new Request(new URL(PATH, APP_URL), { headers }), context)).status).toBe(204);
});
