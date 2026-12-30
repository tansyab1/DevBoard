import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { Alert, AlertActions, AlertDescription, AlertTitle } from "./alert";

type AlertProps = ComponentProps<typeof Alert>;

const VARIANTS: [string, AlertProps, string[]][] = [
  ["default", {}, ["bg-card", "text-card-foreground"]],
  [
    "destructive",
    { variant: "destructive", announce: true },
    ["bg-danger-subtle", "text-danger-foreground"],
  ],
  ["warning", { variant: "warning" }, ["bg-warning-subtle", "text-warning-foreground"]],
  ["info", { variant: "info" }, ["bg-info-subtle", "text-info-foreground"]],
];

function Example(props: AlertProps) {
  return (
    <Alert data-testid="alert" {...props}>
      <svg aria-hidden="true" />
      <AlertTitle>Data is 42 min old</AlertTitle>
      <AlertDescription>The last sync failed.</AlertDescription>
      <AlertActions>
        <button type="button">Refresh</button>
      </AlertActions>
    </Alert>
  );
}

describe.each(["light", "dark"])("Alert in the %s theme", (theme) => {
  beforeEach(() => {
    document.documentElement.className = theme;
  });

  it.each(VARIANTS)("every variant renders: %s", (_, props, classes) => {
    render(<Example {...props} />);

    expect(screen.getByTestId("alert")).toHaveClass(...classes);
    expect(screen.getByText("Data is 42 min old")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it.each(VARIANTS)("axe finds nothing: %s", async (_, props) => {
    const { container } = render(<Example {...props} />);

    await expectNoAxeViolations(container);
  });
});

describe("Alert announcement", () => {
  it.each(["warning", "info"] as const)("%s is a polite status", (variant) => {
    render(<Example variant={variant} />);

    expect(screen.getByRole("status")).toBe(screen.getByTestId("alert"));
  });

  it("destructive interrupts only when it answers an action", () => {
    const { rerender } = render(<Example variant="destructive" announce />);
    expect(screen.getByRole("alert")).toBe(screen.getByTestId("alert"));

    rerender(<Example variant="destructive" announce={false} />);

    expect(screen.getByTestId("alert")).not.toHaveAttribute("role");
  });

  it("default is plain content", () => {
    render(<Example />);

    expect(screen.getByTestId("alert")).not.toHaveAttribute("role");
  });

  it("does not hand its own props to the page", () => {
    render(<Example variant="destructive" announce />);

    expect(screen.getByTestId("alert")).not.toHaveAttribute("announce");
  });
});

describe("Alert content", () => {
  it("never cuts the title", () => {
    render(<AlertTitle>A long title</AlertTitle>);

    expect(screen.getByText("A long title").className).not.toMatch(/truncate|line-clamp/);
  });

  it("stands over the full width, below the icon, when large text leaves no room beside it", () => {
    render(<Example />);

    expect(screen.getByTestId("alert")).toHaveClass(
      "@container",
      "@max-[--spacing(40)]:*:col-span-full",
      "@max-[--spacing(40)]:*:-mx-3",
    );
  });

  it("description and actions keep the colour of the alert", () => {
    render(<Example variant="warning" />);

    expect(screen.getByText("The last sync failed.").className).not.toMatch(/\btext-muted/);
    expect(screen.getByTestId("alert")).toHaveClass(
      "[&_:is(a,button)]:text-inherit",
      "[&_:is(a,button)]:underline",
    );
  });
});
