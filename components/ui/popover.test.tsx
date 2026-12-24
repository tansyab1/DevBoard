import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Button } from "./button";
import {
  Popover,
  PopoverContent,
  type PopoverContentProps,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "./popover";

const VARIANTS = ["default", "breakdown", "help"] as const;

function Example({ variant, open }: Pick<PopoverContentProps, "variant"> & { open?: boolean }) {
  return (
    <>
      <Popover defaultOpen={open}>
        <PopoverTrigger asChild>
          <Button variant="ghost">Score 6</Button>
        </PopoverTrigger>
        <PopoverContent variant={variant}>
          <PopoverTitle>Attention score</PopoverTitle>
          <PopoverDescription>Two rules apply</PopoverDescription>
          <a href="/pull/42">PR #42</a>
          <a href="/issues/7">Issue #7</a>
        </PopoverContent>
      </Popover>
      <button type="button">Next</button>
      <p>Page</p>
    </>
  );
}

const trigger = () => screen.getByRole("button", { name: "Score 6" });
const popover = () => screen.getByRole("dialog", { name: "Attention score" });

describe.each(THEMES)("Popover in the %s theme", (theme) => {
  it("Esc closes and returns focus", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    expect(trigger()).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger()).toHaveAttribute("aria-expanded", "false");

    trigger().focus();
    await user.keyboard("{Enter}");
    expect(trigger()).toHaveAttribute("aria-expanded", "true");
    expect(popover()).toHaveAccessibleDescription("Two rules apply");
    expect(popover()).toContainElement(document.activeElement as HTMLElement);

    await user.tab();
    expect(screen.getByRole("link", { name: "PR #42" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("focus is visible", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.click(trigger());

    expect(focusOverrides(document.body)).toEqual([]);
  });

  it.each(VARIANTS)("axe finds nothing in the variant %s", async (variant) => {
    renderInTheme(theme, <Example open variant={variant} />);

    await expectNoAxeViolations(document.body);
  });
});

describe("Popover", () => {
  it("every variant renders", () => {
    const looks = VARIANTS.map((variant) => {
      const { unmount } = renderInTheme("light", <Example open variant={variant} />);
      const { className } = popover();
      unmount();
      return className;
    });

    expect(new Set(looks).size).toBe(VARIANTS.length);
  });

  it("does not hide the page", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.click(trigger());

    expect(screen.getByRole("button", { name: "Next" })).toBeInTheDocument();
  });

  it("a press outside closes it and returns focus, unless it lands on a control", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);

    await user.click(trigger());
    await user.click(screen.getByText("Page"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(trigger()).toHaveFocus());

    await user.click(trigger());
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
  });

  it("is a stop for the keyboard only while it scrolls", () => {
    const observers: ((entries: ResizeObserverEntry[]) => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: (entries: ResizeObserverEntry[]) => void) {
          observers.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(500);
    const ref = createRef<HTMLDivElement>();
    renderInTheme(
      "light",
      <Popover defaultOpen>
        <PopoverTrigger>Help</PopoverTrigger>
        <PopoverContent ref={ref} aria-label="Help">
          Text
        </PopoverContent>
      </Popover>,
    );
    const measure = () => act(() => observers.forEach((callback) => callback([])));

    measure();
    expect(ref.current).toBe(screen.getByRole("dialog", { name: "Help" }));
    expect(ref.current).toHaveAttribute("tabindex", "0");

    height.mockReturnValue(0);
    measure();
    expect(ref.current).toHaveAttribute("tabindex", "-1");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("fails without a name", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const open = (name?: string) => () =>
      render(
        <Popover defaultOpen>
          <PopoverTrigger>Help</PopoverTrigger>
          <PopoverContent aria-label={name}>Text</PopoverContent>
        </Popover>,
      );

    expect(open()).toThrow("needs a title");
    expect(open("Help")).not.toThrow();
    vi.restoreAllMocks();
  });
});
