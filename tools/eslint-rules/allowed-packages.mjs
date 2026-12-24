import { isBuiltin } from "node:module";

const OWN_FILE = /^(\.|\/|@\/)/;

/** `@scope/name/path` and `name/path` without the path. */
const packageName = (source) =>
  source
    .split("/")
    .slice(0, source.startsWith("@") ? 2 : 1)
    .join("/");

/**
 * Only the packages of ADR-0001 are imported. Option `packages`: names that this file may import.
 * @type {import("eslint").Rule.RuleModule}
 */
export const allowedPackages = {
  meta: {
    type: "problem",
    docs: { description: "Forbid next/font and packages outside ADR-0001" },
    messages: {
      font: "Fonts come from @fontsource-variable (ADR-0001), not from next/font.",
      package:
        "'{{name}}' may not be imported here. tools/eslint-rules/packages.mjs lists the packages of ADR-0001 for each kind of file.",
    },
    schema: [
      {
        type: "object",
        properties: { packages: { type: "array", items: { type: "string" } } },
        required: ["packages"],
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const packages = new Set(context.options[0].packages);

    const check = (source) => {
      if (typeof source?.value !== "string") return;
      const { value } = source;
      if (OWN_FILE.test(value) || isBuiltin(value)) return;
      const name = packageName(value);
      if (value === "next/font" || value.startsWith("next/font/")) {
        context.report({ node: source, messageId: "font" });
      } else if (!packages.has(name)) {
        context.report({ node: source, messageId: "package", data: { name } });
      }
    };
    const checkSource = (node) => check(node.source);

    return {
      ImportDeclaration: checkSource,
      ImportExpression: checkSource,
      ExportAllDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "require") {
          check(node.arguments[0]);
        }
      },
    };
  },
};
