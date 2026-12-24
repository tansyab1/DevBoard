import { moduleSources } from "./ast.mjs";

/**
 * `shadcn add` writes `import { cn } from "cn"`. That function does not know our token names and drops
 * their classes without an error; only the one of `lib/utils.ts` is configured.
 * @type {import("eslint").Rule.RuleModule}
 */
export const noPackageCn = {
  meta: {
    type: "problem",
    docs: { description: "Forbid the package cn outside lib/utils.ts" },
    messages: {
      cn: 'Write import { cn } from "@/lib/utils". The package "cn" does not know our tokens and drops their classes.',
    },
    schema: [],
  },
  create(context) {
    return moduleSources((node, source) => {
      if (source === "cn" || source.startsWith("cn/")) context.report({ node, messageId: "cn" });
    });
  },
};
