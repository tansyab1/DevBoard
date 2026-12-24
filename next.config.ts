import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Otherwise `next dev` writes its own instructions for coding agents to AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

/** Connects `i18n/request.ts`. There is no `i18n` setting: the app has one language and no locale routes. */
const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

export default withNextIntl(nextConfig);
