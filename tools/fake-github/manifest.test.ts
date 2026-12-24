import { createPrivateKey } from "node:crypto";
import { afterEach, beforeEach, expect, test } from "vitest";

import { OWNER } from "./app";
import { startFakeGithub, type FakeGithub } from "./server";

const HOUR = 3_600_000;
const STATE = "state-of-the-test";
const MANIFEST = {
  name: "DevBoard & more",
  url: "https://devboard.example.com",
  redirect_url: "http://127.0.0.1:41234/callback",
  callback_urls: ["https://devboard.example.com/auth/github/callback"],
  public: false,
  default_permissions: { metadata: "read", issues: "read" },
  default_events: ["issues"],
};

let fake: FakeGithub;
beforeEach(async () => {
  fake = await startFakeGithub();
});
afterEach(() => fake.close());

const post = (address: string, fields: Record<string, string>) =>
  fetch(new URL(address, fake.urls.web), {
    method: "POST",
    body: new URLSearchParams(fields),
    redirect: "manual",
  });
const submit = (manifest: unknown) =>
  post(`/settings/apps/new?state=${STATE}`, { manifest: JSON.stringify(manifest) });
const create = (name: string, manifest: unknown = MANIFEST) =>
  post(`/settings/apps?state=${STATE}`, { manifest: JSON.stringify(manifest), name });
const convert = (code: string | null) =>
  fetch(new URL(`/app-manifests/${code}/conversions`, fake.urls.api), { method: "POST" });

async function codeOf(answer: Promise<Response>): Promise<string> {
  const location = new URL((await answer).headers.get("location") ?? "");
  return location.searchParams.get("code") ?? "";
}

test("shows the name for a change, escaped, and creates nothing yet", async () => {
  const page = await submit(MANIFEST);
  const html = await page.text();

  expect(page.status).toBe(200);
  expect(html).toContain('value="DevBoard &amp; more"');
  expect(html).toContain(`action="/settings/apps?state=${STATE}"`);
  expect(html).toContain("Create GitHub App");
});

test("sends the browser back with a code and the state", async () => {
  const answer = await create("My board");
  const location = new URL(answer.headers.get("location") ?? "");

  expect(answer.status).toBe(302);
  expect(location.origin + location.pathname).toBe(MANIFEST.redirect_url);
  expect(location.searchParams.get("state")).toBe(STATE);
  expect(location.searchParams.get("code")).toMatch(/^[\da-f]{40}$/);
});

test("changes the code into the App and its secrets", async () => {
  const answer = await convert(await codeOf(create("My board")));
  const app = (await answer.json()) as Record<string, string>;

  expect(answer.status).toBe(201);
  expect(app).toMatchObject({
    id: 3101,
    slug: "my-board",
    name: "My board",
    owner: { id: OWNER.id, login: OWNER.login, type: "User" },
    external_url: MANIFEST.url,
    html_url: `${fake.urls.web}/apps/my-board`,
    permissions: MANIFEST.default_permissions,
    events: MANIFEST.default_events,
  });
  expect(app.pem).toMatch(/^-----BEGIN RSA PRIVATE KEY-----/);
  expect(createPrivateKey(app.pem ?? "").asymmetricKeyDetails?.modulusLength).toBe(2048);
  expect(app.client_secret).toMatch(/^[\da-f]{40}$/);
  expect(app.webhook_secret).toMatch(/^[\da-f]{40}$/);
});

test("takes a code once and for one hour", async () => {
  const used = await codeOf(create("One"));
  const late = await codeOf(create("Two"));

  expect((await convert(used)).status).toBe(201);
  expect((await convert(used)).status).toBe(404);
  fake.control.advanceClock({ ms: HOUR });
  expect((await convert(late)).status).toBe(404);
});

test("a reset forgets the codes", async () => {
  const code = await codeOf(create("One"));
  fake.control.reset();
  expect((await convert(code)).status).toBe(404);
});

test("the log of requests holds no code", async () => {
  const code = await codeOf(create("One"));
  await convert(code);
  const log = JSON.stringify(fake.control.requests({}));

  expect(log).toContain("/app-manifests/{code}/conversions");
  expect(log).not.toContain(code);
  expect(log).not.toContain(STATE);
});

test.each([
  ["no manifest", {}],
  ["text that is no JSON", { manifest: "{" }],
  ["no homepage", { manifest: JSON.stringify({ ...MANIFEST, url: undefined }) }],
  [
    "no address to return to",
    { manifest: JSON.stringify({ ...MANIFEST, redirect_url: undefined }) },
  ],
  ["an unknown field", { manifest: JSON.stringify({ ...MANIFEST, webhook: true }) }],
  [
    "a webhook without an address",
    { manifest: JSON.stringify({ ...MANIFEST, hook_attributes: {} }) },
  ],
])("refuses %s", async (_name, fields) => {
  expect((await post("/settings/apps/new", fields)).status).toBe(422);
});

test.each(["", "x".repeat(35), "!!"])("refuses the name %j", async (name) => {
  expect((await create(name)).status).toBe(422);
});

test("refuses a name that is taken, and a visitor who is not signed in", async () => {
  expect((await create("One")).status).toBe(302);
  expect((await create("one")).status).toBe(422);
  fake.control.signIn({ decision: "deny" });
  expect((await create("Two")).status).toBe(403);
});
