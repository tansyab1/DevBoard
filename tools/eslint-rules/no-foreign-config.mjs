import { destructured, memberName } from "./ast.mjs";

const READERS = ["getConfig", "readConfig"];

/**
 * A process asks `platform/config` only for its own settings. So `web` never reaches for the key of
 * the App or `APP_ENCRYPTION_KEY`, which belong to the worker (architecture §8).
 * Option `processes`: the names that may be asked for. Option `fromCaller`: the name may also be a
 * variable, for shared code that gets it from its caller.
 * @type {import("eslint").Rule.RuleModule}
 */
export const noForeignConfig = {
  meta: {
    type: "problem",
    docs: { description: "Forbid the configuration of another process" },
    messages: {
      foreign:
        "Call this function directly, with the name of its own process written out ({{ processes }}).",
    },
    schema: [
      {
        type: "object",
        properties: {
          processes: { type: "array", items: { type: "string" } },
          fromCaller: { type: "boolean" },
        },
        required: ["processes"],
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    /** @type {{ processes: string[], fromCaller?: boolean }} */
    const { processes, fromCaller = false } = context.options[0];
    const report = (node) =>
      context.report({ node, messageId: "foreign", data: { processes: processes.join(", ") } });

    /** @param {any} node the place where the function is used */
    function checkUse(node) {
      const { parent } = node;
      if (parent.type === "TSTypeQuery") return;
      const name =
        parent.type === "CallExpression" && parent.callee === node && parent.arguments[0];
      const isAllowed =
        name && (name.type === "Literal" ? processes.includes(name.value) : isVariable(name));
      if (!isAllowed) report(node);
    }

    const isVariable = (node) => fromCaller && node.type === "Identifier";

    /** Checks each use of the variables that `node` declares for `local`. */
    function checkVariable(node, local) {
      context.sourceCode
        .getDeclaredVariables(node)
        .filter((variable) => variable.name === local)
        .flatMap((variable) => variable.references)
        .filter((reference) => !reference.init)
        .forEach((reference) => checkUse(reference.identifier));
    }

    return {
      ImportSpecifier(node) {
        const { imported, local } = /** @type {any} */ (node);
        if (READERS.includes(imported.name)) checkVariable(node, local.name);
      },
      VariableDeclarator(node) {
        destructured(node)
          .filter((property) => READERS.includes(memberName(property) ?? ""))
          .forEach((property) => checkVariable(node, property.value.name));
      },
      MemberExpression(node) {
        if (READERS.includes(memberName(node) ?? "")) checkUse(node);
      },
      ExportNamedDeclaration(node) {
        if (!node.source) return;
        node.specifiers
          .filter((specifier) => READERS.includes(/** @type {any} */ (specifier).local.name))
          .forEach(report);
      },
    };
  },
};
