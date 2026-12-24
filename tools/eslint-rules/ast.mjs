/**
 * Name of a member, for `a.name`, `a["name"]` and `{ name }`. Undefined if it is computed at run time.
 * @param {any} node a MemberExpression or Property
 * @returns {string | undefined}
 */
export function memberName(node) {
  const key = node.type === "Property" ? node.key : node.property;
  if (!node.computed && key.type === "Identifier") return key.name;
  return key.type === "Literal" ? String(key.value) : undefined;
}

/**
 * Whether a node is the global `name`, written alone or as `globalThis.name`.
 * @param {any} node
 * @param {string} name
 */
export function isGlobal(node, name) {
  if (node?.type === "Identifier") return node.name === name;
  return (
    node?.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    ["globalThis", "global", "window", "self"].includes(node.object.name) &&
    memberName(node) === name
  );
}

/**
 * Properties taken out of `node` by `const { a, b } = node`.
 * @param {any} declarator a VariableDeclarator
 * @returns {any[]}
 */
export function destructured(declarator) {
  if (declarator.id.type !== "ObjectPattern") return [];
  return declarator.id.properties.filter((property) => property.type === "Property");
}
