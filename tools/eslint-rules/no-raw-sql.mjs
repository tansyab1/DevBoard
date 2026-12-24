import { destructured, memberName } from "./ast.mjs";

const SQL_START =
  /^\s*(select|insert|update|delete|with|create|alter|drop|truncate|set|begin|commit|rollback|lock|listen|notify|grant|revoke|call|do|copy)\b/i;
const QUERY_METHODS = new Set(["query", "execute"]);

/** First piece of static text of an expression, for `"a"`, `` `a${b}` ``, `"a" + b` and `{ text: "a" }`. */
function leadingText(node) {
  switch (node?.type) {
    case "Literal":
      return typeof node.value === "string" ? node.value : undefined;
    case "TemplateLiteral":
      return node.quasis[0].value.cooked;
    case "BinaryExpression":
      return leadingText(node.left);
    case "ObjectExpression":
      return leadingText(
        node.properties.find((item) => item.type === "Property" && memberName(item) === "text")
          ?.value,
      );
    default:
      return undefined;
  }
}

/**
 * Drizzle's `sql` template turns values into parameters. Raw SQL text does not (NR-024).
 * @type {import("eslint").Rule.RuleModule}
 */
export const noRawSql = {
  meta: {
    type: "problem",
    docs: { description: "Forbid sql.raw and SQL written as a string" },
    messages: {
      raw: "sql.raw puts text into the statement without a parameter. Use the sql template.",
      text: "Write SQL with Drizzle or its sql template, not as a string.",
    },
    schema: [],
  },
  create(context) {
    const names = new Set(["sql"]);
    const isSql = (node) => node?.type === "Identifier" && names.has(node.name);

    return {
      ImportSpecifier(node) {
        const { source } = /** @type {any} */ (node.parent);
        const { imported } = /** @type {any} */ (node);
        const isDrizzle = /^drizzle-orm(\/|$)/.test(source.value);
        if (isDrizzle && imported.name === "sql") names.add(node.local.name);
      },
      MemberExpression(node) {
        if (isSql(node.object) && memberName(node) === "raw") {
          context.report({ node, messageId: "raw" });
        }
      },
      VariableDeclarator(node) {
        if (!isSql(node.init)) return;
        for (const property of destructured(node)) {
          if (memberName(property) === "raw") context.report({ node: property, messageId: "raw" });
        }
      },
      CallExpression(node) {
        const { callee } = node;
        const [statement] = node.arguments;
        if (callee.type !== "MemberExpression" || statement === undefined) return;
        if (!QUERY_METHODS.has(memberName(callee) ?? "")) return;
        if (SQL_START.test(leadingText(statement) ?? "")) {
          context.report({ node: statement, messageId: "text" });
        }
      },
    };
  },
};
