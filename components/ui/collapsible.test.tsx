import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Button } from "./button";
import {
  Collapsible,
  CollapsibleContent,
  type CollapsibleProps,
  CollapsibleTrigger,
} from "./collapsible";

const Notes = (props: CollapsibleProps) => (
  <Collapsible {...props}>
    <CollapsibleTrigger>Release notes</CollapsibleTrigger>
    <CollapsibleContent>
      <a href="#notes">Full notes</a>
    </CollapsibleContent>
  </Collapsible>
);
const trigger = () => screen.getByRole("button", { name: "Release notes" });

describe.each(THEMES)("Collapsible in the %s theme", (theme) => {
  it("keyboard follows the APG pattern", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Notes />);

    await user.tab();
    expect(trigger()).toHaveFocus();
    expect(trigger()).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{Enter}");
    expect(trigger()).toHaveAttribute("aria-expanded", "true");
    expect(trigger()).toHaveFocus();
    const content = document.getElementById(trigger().getAttribute("aria-controls") ?? "");
    expect(content).toContainElement(screen.getByRole("link", { name: "Full notes" }));

    await user.keyboard(" ");
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
  });

  it("hidden content cannot get focus", async () => {
    const user = userEvent.setup();
    renderInTheme(
      theme,
      <>
        <Notes />
        <button type="button">After</button>
      </>,
    );

    await user.tab();
    await user.tab();

    expect(screen.queryByRole("link", { hidden: true })).toBeNull();
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
  });

  it("the caller can control it", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderInTheme(theme, <Notes open onOpenChange={onOpenChange} />);

    await user.click(trigger());

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(trigger()).toHaveAttribute("aria-expanded", "true");
  });

  it("disabled state", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Notes disabled />);

    await user.click(trigger());

    expect(trigger()).toBeDisabled();
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
  });

  it("only opacity moves, never the height", () => {
    renderInTheme(theme, <Notes defaultOpen />);
    const content = screen.getByRole("link").parentElement;

    expect(content).toHaveClass("data-[state=open]:animate-in", "data-[state=open]:fade-in-0");
    expect(content?.className).not.toMatch(/height|slide|zoom|transition/);
  });

  it("another element as trigger keeps its own look", () => {
    renderInTheme(
      theme,
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button size="xs">Release notes</Button>
        </CollapsibleTrigger>
      </Collapsible>,
    );

    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(trigger()).toHaveClass("text-xs", "h-(--density-control-xs)");
    expect(trigger()).not.toHaveClass("text-sm");
  });

  it("axe finds nothing and no class changes the focus style", async () => {
    const { container } = renderInTheme(
      theme,
      <>
        <Notes />
        <Notes defaultOpen />
      </>,
    );

    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });
});
