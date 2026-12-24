import { destructured, isGlobal, memberName } from "./ast.mjs";

/**
 * Only `platform/config` reads the environment, where it is checked at start (architecture §5).
 * Option `allow`: variables that may be read by name.
 * @type {import("eslint").Rule.RuleModule}
 */
export const noProcessEnv = {
  meta: {
    type: "problem",
    docs: { description: "Forbid process.env outside platform/config" },
    messages: {
      env: "Read the environment through platform/config, which checks it at start.",
    },
    schema: [
      {
        type: "object",
        properties: { allow: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    /** @type {string[]} */
    const allow = context.options[0]?.allow ?? [];
    const report = (node) => context.report({ node, messageId: "env" });

    return {
      MemberExpression(node) {
        if (memberName(node) !== "env" || !isGlobal(node.object, "process")) return;
        const { parent } = node;
        const variable =
          parent.type === "MemberExpression" && parent.object === node
            ? memberName(parent)
            : undefined;
        if (variable === undefined || !allow.includes(variable)) report(node);
      },
      VariableDeclarator(node) {
        if (!isGlobal(node.init, "process")) return;
        destructured(node)
          .filter((property) => memberName(property) === "env")
          .forEach(report);
      },
      ImportSpecifier(node) {
        const { source } = /** @type {any} */ (node.parent);
        const { imported } = /** @type {any} */ (node);
        if (/^(node:)?process$/.test(source.value) && imported.name === "env") report(node);
      },
    };
  },
};
