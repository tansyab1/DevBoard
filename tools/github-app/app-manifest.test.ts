import { expect, test } from "vitest";
import { createManifest } from "./app-manifest";

const APP_URL = "https://devboard.example.com";
const REDIRECT = "http://127.0.0.1:41234/callback";

test("the manifest asks for four read permissions and no write", () => {
  // Written out here on purpose: whoever widens the manifest must also change this approved list (ADR-0002).
  expect(createManifest(APP_URL, REDIRECT).default_permissions).toEqual({
    metadata: "read",
    contents: "read",
    issues: "read",
    pull_requests: "read",
  });
});

test("the App is private", () => {
  expect(createManifest(APP_URL, REDIRECT).public).toBe(false);
});

test("the manifest holds the approved events, the four addresses of DevBoard and nothing else", () => {
  expect(createManifest(APP_URL, REDIRECT)).toEqual({
    name: expect.stringMatching(/^DevBoard [\da-f]{6}$/) as string,
    url: APP_URL,
    redirect_url: REDIRECT,
    callback_urls: [`${APP_URL}/auth/github/callback`],
    setup_url: `${APP_URL}/github/setup`,
    public: false,
    request_oauth_on_install: false,
    setup_on_update: false,
    default_permissions: expect.anything() as object,
    hook_attributes: { url: `${APP_URL}/api/webhooks/github`, active: true },
    default_events: [
      "repository",
      "push",
      "release",
      "issues",
      "issue_comment",
      "pull_request",
      "pull_request_review",
    ],
  });
});

test("every App gets a name of its own, because GitHub allows each name once", () => {
  const names = Array.from({ length: 20 }, () => createManifest(APP_URL, REDIRECT).name);
  expect(new Set(names).size).toBe(20);
});

test.each([
  "http://localhost:3000",
  "https://localhost",
  "https://localhost.",
  "https://devboard",
  "https://devboard.test",
  "https://nas.local",
  "https://127.0.0.1",
  "https://192.168.1.20:8443",
  "https://100.64.0.7",
  "https://[::1]",
  "https://[fd00::1]",
])("without a public address there is no webhook and no event: %s", (appUrl) => {
  const manifest = createManifest(appUrl, REDIRECT);
  expect(manifest).not.toHaveProperty("hook_attributes");
  expect(manifest).not.toHaveProperty("default_events");
  expect(manifest).toHaveProperty("default_permissions");
});

test.each(["https://203.0.113.5", "https://[2001:db8::1]", "https://a.example.com:8443"])(
  "a public address gets the webhook: %s",
  (appUrl) => {
    expect(createManifest(appUrl, REDIRECT)).toMatchObject({
      hook_attributes: { url: `${appUrl}/api/webhooks/github` },
    });
  },
);
