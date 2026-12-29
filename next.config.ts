import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const KB = 1_024;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Otherwise `next dev` writes its own instructions for coding agents to AGENTS.md.
  agentRules: false,
  // The optimiser asks this server without a `Host`, which `proxy.ts` refuses. Avatars come from GitHub.
  images: { unoptimized: true },
  // So that `/x/` reaches `proxy.ts` too, and is no redirect without a check.
  skipTrailingSlashRedirect: true,
  experimental: {
    agentUpgrade: false,
    // What Next.js keeps of a body before the route runs. Above it the rest is cut off in silence, in whole
    // pieces of up to 64 KB. With twice `BODY_LIMIT` enough is left for the route to see it was too large.
    proxyClientMaxBodySize: 128 * KB,
  },
};

/** Connects `i18n/request.ts`. There is no `i18n` setting: the app has one language and no locale routes. */
const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

export default withNextIntl(nextConfig);
