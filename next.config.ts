import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Otherwise `next dev` writes its own instructions for coding agents to AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
