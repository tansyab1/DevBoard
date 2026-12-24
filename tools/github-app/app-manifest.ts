/**
 * The registration that `pnpm github:register` asks GitHub for (ADR-0002).
 * https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest
 */
import { randomBytes } from "node:crypto";
import { BlockList, isIP } from "node:net";

/** Everything that the App may do. The test holds the approved list a second time. */
export const APP_PERMISSIONS = {
  metadata: "read",
  contents: "read",
  issues: "read",
  pull_requests: "read",
} as const;

const APP_EVENTS = [
  "repository",
  "push",
  "release",
  "issues",
  "issue_comment",
  "pull_request",
  "pull_request_review",
] as const;

const PRIVATE_ADDRESSES = new BlockList();
for (const [network, prefix] of [
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const) {
  PRIVATE_ADDRESSES.addSubnet(network, prefix, "ipv4");
}
PRIVATE_ADDRESSES.addAddress("::1", "ipv6");
PRIVATE_ADDRESSES.addSubnet("fc00::", 7, "ipv6");
PRIVATE_ADDRESSES.addSubnet("fe80::", 10, "ipv6");

const PRIVATE_NAME = /(^|\.)(localhost|test|local|internal|lan|home\.arpa)$/;

/** Whether GitHub can perhaps reach the host. A name is judged by its form; nothing is looked up. */
function isPublicHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$|\.$/g, "");
  const version = isIP(host);
  if (version !== 0) return !PRIVATE_ADDRESSES.check(host, version === 6 ? "ipv6" : "ipv4");
  return host.includes(".") && !PRIVATE_NAME.test(host);
}

/**
 * Without a public address no webhook can arrive, so the App gets neither a webhook nor events, and
 * DevBoard syncs by its timer. The owner can add both in the settings of the App.
 */
export function createManifest(appUrl: string, redirectUrl: string) {
  return {
    // GitHub gives each name only once. The owner can change it before the App is made.
    name: `DevBoard ${randomBytes(3).toString("hex")}`,
    url: appUrl,
    redirect_url: redirectUrl,
    callback_urls: [`${appUrl}/auth/github/callback`],
    setup_url: `${appUrl}/github/setup`,
    public: false,
    request_oauth_on_install: false,
    setup_on_update: false,
    default_permissions: APP_PERMISSIONS,
    ...(isPublicHost(new URL(appUrl).hostname) && {
      hook_attributes: { url: `${appUrl}/api/webhooks/github`, active: true },
      default_events: APP_EVENTS,
    }),
  };
}
