import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Input } from "./input";
import { Label } from "./label";

const fields = (
  <>
    <Label htmlFor="name">App name</Label>
    <Input id="name" />
    <Label htmlFor="login" requiredText="(required)">
      GitHub login
    </Label>
    <Input id="login" required />
    <Label htmlFor="path">Path</Label>
    <Input id="path" disabled />
  </>
);

// A label has one variant, no size and no loading state, and it never takes focus itself.
describe.each(THEMES)("Label in the %s theme", (theme) => {
  it("every variant and size renders, with the required marker as text", () => {
    renderInTheme(theme, fields);

    expect(screen.getByRole("textbox", { name: "App name" })).not.toBeRequired();
    expect(screen.getByRole("textbox", { name: "GitHub login (required)" })).toBeRequired();
  });

  it("disabled state follows the field before or after it", () => {
    renderInTheme(theme, fields);

    expect(screen.getByRole("textbox", { name: "Path" })).toBeDisabled();
    // jsdom has no styles, so the look itself is checked in a browser.
    expect(screen.getByText("Path")).toHaveClass(
      "peer-disabled:opacity-50",
      "has-[+:disabled]:opacity-50",
    );
  });

  it("focus is visible on the field that a press on the label selects", async () => {
    const user = userEvent.setup();
    const { container } = renderInTheme(theme, fields);

    await user.click(screen.getByText("App name"));

    expect(screen.getByRole("textbox", { name: "App name" })).toHaveFocus();
    expect(focusOverrides(container)).toEqual([]);
  });

  it("axe finds nothing", async () => {
    const { container } = renderInTheme(theme, fields);

    await expectNoAxeViolations(container);
  });
});
