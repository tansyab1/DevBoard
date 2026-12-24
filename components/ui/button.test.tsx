import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Button } from "./button";

const VARIANTS = [
  "default",
  "secondary",
  "outline",
  "ghost",
  "destructive",
  "link",
  "subtle",
] as const;
const TEXT_SIZES = ["xs", "sm", "default", "lg"] as const;
const ICON_SIZES = ["icon-xs", "icon-sm", "icon", "icon-lg"] as const;

describe.each(THEMES)("Button in the %s theme", (theme) => {
  it("every variant and size renders", () => {
    renderInTheme(
      theme,
      <>
        {VARIANTS.flatMap((variant) =>
          [...TEXT_SIZES, ...ICON_SIZES].map((size) => (
            <Button key={`${variant} ${size}`} variant={variant} size={size}>
              {`${variant} ${size}`}
            </Button>
          )),
        )}
      </>,
    );

    const buttons = screen.getAllByRole("button");
    const looks = new Set(buttons.map((button) => button.className));
    expect(buttons).toHaveLength(VARIANTS.length * 8);
    expect(looks.size).toBe(buttons.length);
  });

  it("disabled and loading states", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderInTheme(
      theme,
      <>
        <Button disabled onClick={onClick}>
          Hide
        </Button>
        <Button loading onClick={onClick}>
          Refresh
        </Button>
      </>,
    );
    const loading = screen.getByRole("button", { name: "Refresh" });

    await user.click(screen.getByRole("button", { name: "Hide" }));
    await user.click(loading);
    loading.focus();
    await user.keyboard("{Enter} ");

    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Hide" })).toBeDisabled();
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(loading).toHaveAttribute("aria-disabled", "true");
  });

  it("focus is visible", async () => {
    const user = userEvent.setup();
    const { container } = renderInTheme(
      theme,
      <>
        {VARIANTS.map((variant) => (
          <Button key={variant} variant={variant}>
            {variant}
          </Button>
        ))}
      </>,
    );

    await user.tab();

    expect(screen.getByRole("button", { name: "default" })).toHaveFocus();
    expect(focusOverrides(container)).toEqual([]);
  });

  it("axe finds nothing", async () => {
    const { container } = renderInTheme(
      theme,
      <>
        {VARIANTS.map((variant) => (
          <Button key={variant} variant={variant}>
            {variant}
          </Button>
        ))}
        <Button disabled>Hide</Button>
        <Button loading>Refresh</Button>
        <Button size="icon" loading aria-label="Settings">
          <SettingsIcon />
        </Button>
        <Button asChild>
          <a href="/inbox">Inbox</a>
        </Button>
      </>,
    );

    await expectNoAxeViolations(container);
  });
});

describe("Button", () => {
  it("runs its action once per press", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderInTheme("light", <Button onClick={onClick}>Refresh</Button>);

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await user.keyboard("{Enter}");

    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("keeps focus and its label when loading starts and ends", async () => {
    const user = userEvent.setup();
    const { rerender } = renderInTheme("light", <Button>Refresh</Button>);
    const button = screen.getByRole("button", { name: "Refresh" });
    await user.tab();

    rerender(<Button loading>Refresh</Button>);
    expect(button).toHaveFocus();
    expect(button).toHaveAccessibleName("Refresh");
    expect(button.querySelector("[data-slot=button-spinner]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );

    rerender(<Button>Refresh</Button>);
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute("aria-busy");
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button.querySelector("svg")).toBeNull();
  });

  it("does not submit a form unless it says so, and never while loading", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const form = (loading: boolean) => (
      <form onSubmit={onSubmit}>
        <input aria-label="Name" />
        <Button>Cancel</Button>
        <Button type="submit" loading={loading}>
          Save
        </Button>
      </form>
    );
    const { rerender } = renderInTheme("light", form(true));

    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.type(screen.getByRole("textbox"), "x{Enter}");
    rerender(form(false));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("does nothing when the caller marks it as aria-disabled", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderInTheme(
      "light",
      <Button aria-disabled onClick={onClick}>
        Refresh
      </Button>,
    );

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(onClick).not.toHaveBeenCalled();
  });

  it("gives its look to a link, without the attributes of a button", () => {
    renderInTheme(
      "light",
      <Button asChild className="w-full">
        <a href="/inbox">Inbox</a>
      </Button>,
    );

    const link = screen.getByRole("link", { name: "Inbox" });
    expect(link).toHaveClass("bg-primary", "w-full");
    expect(link).not.toHaveAttribute("type");
  });

  it("lets a class of the caller win", () => {
    renderInTheme("light", <Button className="h-(--shell-top-bar-height)">Refresh</Button>);

    const button = screen.getByRole("button");
    expect(button).toHaveClass("h-(--shell-top-bar-height)");
    expect(button).not.toHaveClass("h-(--density-control-md)");
  });
});
