import { memberName } from "./ast.mjs";

/** Absolute lengths and lengths relative to a font. Percent, viewport, `fr` and `ch` stay free. */
const LENGTH = /(?<![\w.])(?:\d+\.?\d*|\.\d+)(?:px|rem|em|ex|pt|pc|cm|mm|in|q)\b/gi;
const WHOLE_LENGTH = /^-?(?:\d+\.?\d*|\.\d+)(?:px|rem|em)$/i;
const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*[\d.]/i;
const HEX = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])/i;
const COLOR_KEYWORD = /^(?:none|currentcolor|transparent|inherit|initial|unset|revert)$/i;

const PALETTE =
  /^(?:bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|outline|fill|stroke|from|via|to|decoration|divide|accent|caret|placeholder|(?:inset-|drop-|text-)?shadow|inset-ring)-(?:black|white|[a-z]+-(?:50|[1-9]00|950))(?:\/.+)?$/;
/** Scales that have tokens, with an arbitrary number or time: `z-[60]`, `duration-[250ms]`. */
const SCALE = /^(?:z|duration|delay|font|leading|tracking)-\[-?[\d.]+(?:ms|s)?\]$/;

const COLOR_ATTRIBUTES = new Set(["fill", "stroke", "stopColor", "floodColor", "lightingColor"]);
const COLOR_STYLES = /^(?:fill|stroke|background)$|color$/i;
const LINK_ATTRIBUTES = new Set(["href", "id", "htmlFor"]);
const UNITLESS_STYLES = new Set([
  "flex",
  "flexGrow",
  "flexShrink",
  "gridColumn",
  "gridRow",
  "opacity",
  "order",
  "scale",
]);
/** Nodes that pass a value on without changing it. */
const TRANSPARENT = new Set([
  "ConditionalExpression",
  "JSXExpressionContainer",
  "LogicalExpression",
  "TemplateLiteral",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "UnaryExpression",
]);

/** Splits `hover:[&_a:b]:p-4` at the colons outside brackets. */
function splitVariants(token) {
  let depth = 0;
  const parts = [""];
  for (const char of token) {
    if ("[(".includes(char)) depth += 1;
    if ("])".includes(char)) depth -= 1;
    if (char === ":" && depth === 0) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts;
}

/** The parts of a string that are Tailwind classes with an arbitrary value or a palette colour. */
function readClass(token) {
  const parts = splitVariants(token);
  const utility = (parts.at(-1) ?? "").replace(/^!?-?|!$/g, "");
  const variants = parts.slice(0, -1).filter((part) => /^(?:min|max|@)|^\[@/.test(part));
  return { utility, sized: [...variants, utility].filter((part) => /\[.+\]/.test(part)) };
}

/** Where a value is used: the attribute, and the property if it is inside `style`. */
function usage(node) {
  let value = node;
  while (TRANSPARENT.has(value.parent?.type)) value = value.parent;
  if (value.parent?.type === "JSXAttribute") return { attribute: value.parent.name.name };
  if (value.parent?.type !== "Property" || value.parent.value !== value) return {};
  const object = value.parent.parent;
  let holder = object.parent;
  while (TRANSPARENT.has(holder?.type)) holder = holder.parent;
  const isStyle = holder?.type === "JSXAttribute" && holder.name.name === "style";
  return isStyle ? { style: memberName(value.parent) ?? "" } : {};
}

/**
 * Colours, sizes and shadows come from the tokens of `design/tokens.json` (NR-025).
 * Option `allowedLengths`: lengths that a class or style may hold.
 * @type {import("eslint").Rule.RuleModule}
 */
export const noRawVisualValues = {
  meta: {
    type: "problem",
    docs: { description: "Forbid raw colours and arbitrary sizes" },
    messages: {
      color: "'{{value}}' is a raw colour. Use a colour token, for example bg-background.",
      length: "'{{value}}' is a raw size. Use a step of the scale or a token variable.",
      scale: "'{{value}}' is not a step of its token scale. Use the token variable.",
    },
    schema: [
      {
        type: "object",
        properties: { allowedLengths: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const allowed = new Set(context.options[0]?.allowedLengths ?? []);
    const report = (node, messageId, value) =>
      context.report({ node, messageId, data: { value: value.trim() } });
    const hasRawLength = (text) =>
      [...text.replaceAll("_", " ").matchAll(LENGTH)].some(
        ([length]) => Number.parseFloat(length) !== 0 && !allowed.has(length),
      );

    /** Reports a class and says whether it did. */
    const checkClass = (node, token) => {
      const { utility, sized } = readClass(token);
      const arbitrary = utility.includes("[") ? utility.slice(utility.indexOf("[")) : "";
      if (PALETTE.test(utility) || HEX.test(arbitrary) || COLOR_FUNCTION.test(arbitrary)) {
        report(node, "color", token);
      } else if (sized.some(hasRawLength)) report(node, "length", token);
      else if (SCALE.test(utility)) report(node, "scale", token);
      else return false;
      return true;
    };

    const isRawColor = (text, { attribute, style }) => {
      if (COLOR_FUNCTION.test(text)) return true;
      const isColorPlace =
        COLOR_ATTRIBUTES.has(attribute) || (style !== undefined && COLOR_STYLES.test(style));
      if (isColorPlace && /^[a-z]+$/i.test(text)) return !COLOR_KEYWORD.test(text);
      const hex = HEX.exec(text)?.[0];
      // "#123" is also the number of an issue.
      return hex !== undefined && (isColorPlace || style !== undefined || /[a-f]/i.test(hex));
    };

    const checkText = (node, text) => {
      const place = usage(node);
      if (LINK_ATTRIBUTES.has(place.attribute)) return;
      const tokens = text.split(/\s+/).filter(Boolean);
      const reported = tokens.filter((token) => checkClass(node, token));
      if (reported.length > 0) return;
      // Colours inside a selector belong to a library: [&_[stroke='#fff']]:stroke-border
      const rest = tokens.filter((token) => !token.includes("[")).join(" ");
      if (isRawColor(rest, place)) report(node, "color", text);
      else if (WHOLE_LENGTH.test(rest) || place.style !== undefined) {
        if (hasRawLength(rest)) report(node, "length", text);
      }
    };

    return {
      Literal(node) {
        if (/^(?:Import|Export)/.test(node.parent.type)) return;
        if (typeof node.value === "string") checkText(node, node.value);
        if (typeof node.value !== "number" || node.value === 0) return;
        const { style } = usage(node);
        if (style !== undefined && !style.startsWith("--") && !UNITLESS_STYLES.has(style)) {
          report(node, "length", String(node.value));
        }
      },
      TemplateElement(node) {
        checkText(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};
