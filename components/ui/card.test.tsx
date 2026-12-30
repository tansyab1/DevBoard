import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./card";

const VARIANTS = [
  ["default", "shadow-1"],
  ["flat", "shadow-none"],
  ["danger", "border-destructive"],
] as const;

function Example(props: ComponentProps<typeof Card>) {
  return (
    <Card data-testid="card" {...props}>
      <CardHeader>
        <CardTitle headingLevel={2}>Import</CardTitle>
        <CardDescription>Choose repositories</CardDescription>
        <CardAction>
          <button type="button">Help</button>
        </CardAction>
      </CardHeader>
      <CardContent>42 repositories</CardContent>
      <CardFooter>
        <button type="button">Start import</button>
      </CardFooter>
    </Card>
  );
}

describe.each(["light", "dark"])("Card in the %s theme", (theme) => {
  beforeEach(() => {
    document.documentElement.className = theme;
  });

  it.each(VARIANTS)("every variant renders: %s", (variant, style) => {
    render(<Example variant={variant} />);

    expect(screen.getByTestId("card")).toHaveClass("bg-card", "rounded-lg", "border", style);
    for (const text of ["Import", "Choose repositories", "42 repositories"])
      expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each(VARIANTS)("axe finds nothing: %s", async (variant) => {
    const { container } = render(<Example variant={variant} />);

    await expectNoAxeViolations(container);
  });

  it("axe finds nothing in a card that is a link", async () => {
    const { container } = render(
      <Card interactive>
        <CardTitle headingLevel={3}>
          <a href="https://devboard.example/apps/octo-owner/alpha">alpha</a>
        </CardTitle>
      </Card>,
    );

    await expectNoAxeViolations(container);
  });
});

describe("Card", () => {
  it("shows hover and focus only when the whole card is a link", () => {
    const states = ["hover:bg-accent", "has-focus-visible:outline-ring"];
    const { rerender } = render(<Example interactive />);
    expect(screen.getByTestId("card")).toHaveClass(...states);

    rerender(<Example />);

    for (const state of states) expect(screen.getByTestId("card")).not.toHaveClass(state);
  });

  it.each([2, 3, 4] as const)("the title is a heading of level %i in one size", (level) => {
    render(<CardTitle headingLevel={level}>Import</CardTitle>);

    expect(screen.getByRole("heading", { level, name: "Import" })).toHaveClass(
      "text-lg",
      "font-semibold",
    );
  });
});
