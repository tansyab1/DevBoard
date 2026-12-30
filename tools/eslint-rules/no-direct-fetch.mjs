import { isGlobal } from "./ast.mjs";

/**
 * Only `platform/http` and `platform/github` send requests, because they hold the host allow-list,
 * the time limits and the request budget (architecture §5, ADR-0006).
 * @type {import("eslint").Rule.RuleModule}
 */
export const noDirectFetch = {
  meta: {
    type: "problem",
    docs: { description: "Forbid the global fetch outside platform/http and platform/github" },
    messages: {
      fetch:
        "Send requests through platform/http (client.ts in the browser, outbound.ts on the server) or platform/github.",
    },
    schema: [],
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: "fetch" });

    return {
      "Program:exit"(node) {
        const globalScope = context.sourceCode.getScope(node);
        const known = globalScope.set.get("fetch");
        const references = [
          ...globalScope.through,
          // A configured global is a variable without a definition.
          ...(known && known.defs.length === 0 ? known.references : []),
        ];
        const isValue = ({ identifier }) =>
          identifier.name === "fetch" && identifier.parent.type !== "TSTypeQuery";
        new Set(references.filter(isValue).map(({ identifier }) => identifier)).forEach(report);
      },
      MemberExpression(node) {
        if (isGlobal(node, "fetch")) report(node);
      },
    };
  },
};
