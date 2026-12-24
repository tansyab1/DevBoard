import { screen } from "@testing-library/react";
import { InboxIcon } from "lucide-react";
import { describe, expect, it } from "vitest";
import { Button } from "@/components/ui/button";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { EmptyState } from "./empty-state";

const VARIANTS = ["neutral", "positive", "error", "not-found"] as const;
const SIZES = [false, true];
const TEXTS = {
  icon: InboxIcon,
  title: "No apps to show",
  description: "Import repositories from GitHub.",
};

describe.each(THEMES)("EmptyState in the %s theme", (theme) => {
  describe.each(VARIANTS)("%s", (variant) => {
    it.each(SIZES)("each state has text and an icon, compact %s", (compact) => {
      const { container } = renderInTheme(
        theme,
        <EmptyState {...TEXTS} headingLevel={2} variant={variant} compact={compact} />,
      );

      expect(screen.getByRole("heading", { level: 2, name: TEXTS.title })).toBeInTheDocument();
      expect(screen.getByText(TEXTS.description)).toBeInTheDocument();
      expect(container.querySelector("svg")).toHaveClass("lucide-inbox");
      expect(container.querySelector("svg:not([aria-hidden=true])")).toBeNull();
    });

    it.each(SIZES)("axe finds nothing, compact %s", async (compact) => {
      const { container } = renderInTheme(
        theme,
        <EmptyState
          {...TEXTS}
          headingLevel={2}
          variant={variant}
          compact={compact}
          actions={<Button>Import repositories</Button>}
        />,
      );

      await expectNoAxeViolations(container);
    });
  });
});

it("a positive one has a check on its icon, and the others do not", () => {
  const checks = VARIANTS.map((variant) => {
    const { container, unmount } = renderInTheme(
      "light",
      <EmptyState {...TEXTS} headingLevel={2} variant={variant} />,
    );
    const count = container.querySelectorAll(".lucide-check").length;
    unmount();
    return count;
  });

  expect(checks).toEqual([0, 1, 0, 0]);
});

it.each([1, 2, 3, 4] as const)("takes its heading level from the page: %s", (headingLevel) => {
  renderInTheme("light", <EmptyState {...TEXTS} headingLevel={headingLevel} />);

  expect(screen.getByRole("heading", { level: headingLevel })).toHaveTextContent(TEXTS.title);
});

it("a page can move the focus to its h1, which is no Tab stop", () => {
  renderInTheme("light", <EmptyState {...TEXTS} headingLevel={1} />);
  const heading = screen.getByRole("heading", { level: 1 });

  heading.focus();

  expect(heading).toHaveFocus();
  expect(heading).toHaveAttribute("tabindex", "-1");
});

it("shows its actions, and no empty box without them", () => {
  const { container, rerender } = renderInTheme(
    "light",
    <EmptyState {...TEXTS} headingLevel={2} actions={<Button>Go to overview</Button>} />,
  );
  expect(screen.getByRole("button", { name: "Go to overview" })).toBeInTheDocument();
  expect(container.querySelector("[data-slot=empty-state-actions]")).not.toBeNull();

  rerender(<EmptyState {...TEXTS} headingLevel={2} />);

  expect(container.querySelector("[data-slot=empty-state-actions]")).toBeNull();
});
