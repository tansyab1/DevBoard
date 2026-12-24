import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Label } from "./label";
import { Switch } from "./switch";

describe.each(THEMES)("Switch in the %s theme", (theme) => {
  it("keyboard follows the APG pattern", async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    renderInTheme(theme, <Switch aria-label="Include forks" onCheckedChange={onCheckedChange} />);
    const control = screen.getByRole("switch", { name: "Include forks" });
    expect(control).not.toBeChecked();

    await user.tab();
    expect(control).toHaveFocus();
    await user.keyboard(" ");
    expect(control).toBeChecked();
    await user.keyboard("{Enter}");
    expect(control).not.toBeChecked();

    expect(onCheckedChange.mock.calls).toEqual([[true], [false]]);
  });

  it("invalid state is linked with aria-describedby", () => {
    renderInTheme(
      theme,
      <>
        <Switch aria-label="Include forks" aria-invalid aria-describedby="message" />
        <p id="message">Your change was not saved. Try again.</p>
      </>,
    );

    const control = screen.getByRole("switch");
    expect(control).toBeInvalid();
    expect(control).toHaveClass("aria-invalid:border-destructive");
    expect(control).toHaveAccessibleDescription("Your change was not saved. Try again.");
  });

  it("shows its state by the place of the thumb", () => {
    renderInTheme(theme, <Switch aria-label="Include forks" defaultChecked />);

    const thumb = screen.getByRole("switch").querySelector("[data-slot=switch-thumb]");
    expect(thumb).toHaveAttribute("data-state", "checked");
    expect(thumb).toHaveClass("data-[state=checked]:translate-x-4");
  });

  it("a disabled switch cannot be changed or reached", async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    renderInTheme(
      theme,
      <Switch aria-label="Include forks" disabled onCheckedChange={onCheckedChange} />,
    );

    await user.click(screen.getByRole("switch"));
    await user.tab();

    expect(onCheckedChange).not.toHaveBeenCalled();
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(document.body).toHaveFocus();
  });

  it("focus is visible", () => {
    const { container } = renderInTheme(theme, <Switch aria-label="Include forks" />);

    expect(focusOverrides(container)).toEqual([]);
  });

  it("axe finds nothing", async () => {
    const { container } = renderInTheme(
      theme,
      <>
        <Switch id="forks" />
        <Label htmlFor="forks">Include forks</Label>
        <Switch aria-label="On" defaultChecked />
        <Switch aria-label="Disabled" disabled />
        <Switch aria-label="Invalid" aria-invalid />
      </>,
    );

    await expectNoAxeViolations(container);
  });
});

describe("Switch", () => {
  it("is named and changed by its label, which is dimmed with it", async () => {
    const user = userEvent.setup();
    renderInTheme(
      "light",
      <>
        <Switch id="forks" />
        <Label htmlFor="forks">Include forks</Label>
      </>,
    );

    await user.click(screen.getByText("Include forks"));

    const control = screen.getByRole("switch", { name: "Include forks" });
    expect(control).toBeChecked();
    expect(control).toHaveClass("peer");
  });

  it("follows its owner and sends its value with a form", async () => {
    const user = userEvent.setup();
    const ref = createRef<HTMLButtonElement>();
    const { container, rerender } = renderInTheme(
      "light",
      <form>
        <Switch ref={ref} aria-label="Include forks" name="forks" value="yes" checked={false} />
      </form>,
    );
    const form = () => new FormData(container.querySelector("form") ?? undefined);

    await user.click(screen.getByRole("switch"));
    expect(screen.getByRole("switch")).not.toBeChecked();
    expect(form().get("forks")).toBeNull();

    rerender(
      <form>
        <Switch ref={ref} aria-label="Include forks" name="forks" value="yes" checked />
      </form>,
    );
    expect(form().get("forks")).toBe("yes");
    expect(ref.current).toBe(screen.getByRole("switch"));
  });
});
