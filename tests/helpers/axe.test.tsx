import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import OverviewPage from "@/app/(owner)/page";
import { expectNoAxeViolations } from "./axe";

test("a page without findings passes", async () => {
  const { container } = render(<OverviewPage />);

  expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
  await expectNoAxeViolations(container);
});

test("a finding fails with the rule and the element", async () => {
  const { container } = render(<input type="text" />);

  await expect(expectNoAxeViolations(container)).rejects.toThrow(/label[\s\S]*<input type="text">/);
});
