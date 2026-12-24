import axe, { type Result } from "axe-core";

/**
 * Rules that need a layout or a whole page. jsdom has no layout, and a component test renders a
 * fragment, so the browser harness of T-023 checks these.
 */
const PAGE_RULES = ["color-contrast", "region"];

const describeViolation = ({ id, help, nodes }: Result) =>
  [`${id}: ${help}`, ...nodes.map((node) => `  ${node.html}`)].join("\n");

/** Fails with the rule and the elements when axe finds anything in a rendered component. */
export async function expectNoAxeViolations(container: Element): Promise<void> {
  const { violations } = await axe.run(container, {
    resultTypes: ["violations"],
    rules: Object.fromEntries(PAGE_RULES.map((id) => [id, { enabled: false }])),
  });
  if (violations.length > 0) {
    throw new Error(
      `axe found ${violations.length}:\n${violations.map(describeViolation).join("\n")}`,
    );
  }
}
