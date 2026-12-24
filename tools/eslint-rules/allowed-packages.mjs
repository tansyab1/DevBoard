import { isBuiltin } from "node:module";

import { moduleSources } from "./ast.mjs";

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

    return moduleSources((node, source) => {
      if (OWN_FILE.test(source) || isBuiltin(source)) return;
      const name = packageName(source);
      if (source === "next/font" || source.startsWith("next/font/")) {
        context.report({ node, messageId: "font" });
      } else if (!packages.has(name)) {
        context.report({ node, messageId: "package", data: { name } });
      }
    });
  },
};
