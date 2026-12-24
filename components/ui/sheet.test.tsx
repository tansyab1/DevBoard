import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Button } from "./button";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  type SheetContentProps,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  type SheetProps,
  SheetTitle,
  SheetTrigger,
} from "./sheet";

const SIDES = ["right", "bottom", "left"] as const;

function Example({ side, ...props }: SheetProps & Pick<SheetContentProps, "side">) {
  return (
    <Sheet {...props}>
      <SheetTrigger asChild>
        <Button>Open sync</Button>
      </SheetTrigger>
      <SheetContent closeLabel="Close" side={side}>
        <SheetHeader>
          <SheetTitle>Sync</SheetTitle>
          <SheetDescription>48 apps</SheetDescription>
          <Button>Refresh all</Button>
        </SheetHeader>
        <SheetBody>Apps</SheetBody>
        <SheetFooter>
          <SheetClose asChild>
            <Button variant="outline">Done</Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

const trigger = () => screen.getByRole("button", { name: "Open sync" });
const sheet = () => screen.getByRole("dialog", { name: "Sync" });
const scrim = () => document.querySelector("[data-slot=sheet-overlay]") as HTMLElement;

describe.each(THEMES)("Sheet in the %s theme", (theme) => {
  it("Esc closes and returns focus", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);

    await user.click(trigger());
    expect(sheet()).toHaveAccessibleDescription("48 apps");
    expect(screen.getByRole("button", { name: "Refresh all" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("focus stays inside a modal", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.click(trigger());

    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Refresh all" })).toHaveFocus();
  });

  it("a locked dialog cannot be closed", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderInTheme(theme, <Example defaultOpen locked onOpenChange={onOpenChange} />);

    await user.keyboard("{Escape}");
    await user.click(scrim());
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(sheet()).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("focus is visible", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.click(trigger());

    expect(focusOverrides(document.body)).toEqual([]);
  });

  it.each(SIDES)("axe finds nothing on the %s", async (side) => {
    renderInTheme(theme, <Example defaultOpen side={side} />);

    await expectNoAxeViolations(document.body);
  });
});

describe("Sheet", () => {
  it("comes from the right unless the caller names another side", () => {
    const looks = [undefined, ...SIDES].map((side) => {
      const { unmount } = renderInTheme("light", <Example defaultOpen side={side} />);
      const { className } = sheet();
      unmount();
      return className;
    });

    expect(looks[0]).toBe(looks[1]);
    expect(new Set(looks).size).toBe(SIDES.length);
  });

  it("a press on the scrim closes it and returns focus", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.click(trigger());

    await user.click(scrim());

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(trigger()).toHaveFocus());
  });
});
