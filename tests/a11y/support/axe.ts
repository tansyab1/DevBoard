import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { waitUntilStill } from "@/tests/e2e/support/theme";

/** NR-001: "axe reports 0 serious and 0 critical violations". */
const FAILING = ["serious", "critical"];

export interface AxeOptions {
  /**
   * Looks only at this part. Needed while a `Select` is open: Radix hides the page behind the list from
   * screen readers but leaves its controls focusable, which axe reports although the focus cannot leave the
   * list. Pass `[role="listbox"]` then, and look at the whole page while the list is closed.
   */
  readonly include?: string;
}

/**
 * Fails with the rule and the elements when axe finds a serious or critical violation. It first waits until
 * nothing fades: the text of a tooltip that is closing has too little contrast in its last frames.
 */
export async function expectNoAxeViolations(page: Page, { include }: AxeOptions = {}) {
  await waitUntilStill(page);
  const builder = new AxeBuilder({ page });
  const { violations } = await (
    include === undefined ? builder : builder.include(include)
  ).analyze();
  const failing = violations.filter(({ impact }) => FAILING.includes(impact ?? ""));
  if (failing.length === 0) return;
  const lines = failing.flatMap(({ id, impact, help, nodes }) => [
    `${id} (${impact}): ${help}`,
    ...nodes.map(({ html, failureSummary = "" }) => `  ${html}\n    ${failureSummary}`),
  ]);
  throw new Error(`axe found ${failing.length}:\n${lines.join("\n")}`);
}
