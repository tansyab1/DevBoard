/** Attributes, and props of our own components, whose value a person reads or hears. */
const TEXT_ATTRIBUTES = new Set([
  "alt",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "description",
  "label",
  "placeholder",
  "title",
]);

const hasWords = (text) => /\p{L}/u.test(text);

/** Literal parts of an expression that end up on the screen. */
function literalParts(node) {
  switch (node?.type) {
    case "Literal":
      return typeof node.value === "string" && hasWords(node.value) ? [node] : [];
    case "TemplateLiteral":
      return node.quasis.some((quasi) => hasWords(quasi.value.raw)) ? [node] : [];
    case "ConditionalExpression":
      return [...literalParts(node.consequent), ...literalParts(node.alternate)];
    case "LogicalExpression":
      // The left side of `&&` is a condition, not a text.
      return [
        ...(node.operator === "&&" ? [] : literalParts(node.left)),
        ...literalParts(node.right),
      ];
    case "BinaryExpression":
      return node.operator === "+" ? [...literalParts(node.left), ...literalParts(node.right)] : [];
    case "JSXExpressionContainer":
    case "TSAsExpression":
      return literalParts(node.expression);
    default:
      return [];
  }
}

const isToast = (callee) =>
  callee.type === "MemberExpression"
    ? isToast(callee.object)
    : callee.type === "Identifier" && callee.name === "toast";

/**
 * Every text of the interface comes from `messages/en.json` (NR-018).
 * @type {import("eslint").Rule.RuleModule}
 */
export const noLiteralText = {
  meta: {
    type: "problem",
    docs: { description: "Forbid interface text outside the message catalogue" },
    messages: { literal: "Take interface text from messages/en.json with next-intl." },
    schema: [],
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: "literal" });

    return {
      JSXText(node) {
        if (hasWords(node.value)) report(node);
      },
      JSXExpressionContainer(node) {
        if (node.parent.type !== "JSXAttribute") literalParts(node).forEach(report);
      },
      JSXAttribute(node) {
        if (TEXT_ATTRIBUTES.has(node.name.name)) literalParts(node.value).forEach(report);
      },
      CallExpression(node) {
        if (isToast(node.callee)) literalParts(node.arguments[0]).forEach(report);
      },
    };
  },
};
