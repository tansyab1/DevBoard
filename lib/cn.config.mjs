/**
 * The names of our tokens (design/tokens.json) that the package cn does not know. `pnpm cn:build` makes
 * lib/cn-tables.gen.ts of it, so that no browser has to.
 */
const config = {
  extend: {
    theme: {
      text: ["2xs", "display"],
      "font-weight": ["regular"],
      leading: ["body", "prose"],
      tracking: ["display", "heading", "body", "caps"],
      shadow: ["0", "1", "2", "3"],
      ease: ["standard", "out-expo", "in"],
    },
  },
};

export default config;
