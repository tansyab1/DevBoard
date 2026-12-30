import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EyeOffIcon } from "lucide-react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Button } from "./button";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "./dropdown-menu";

type ExampleProps = {
  onHide?: (event: Event) => void;
  disabled?: boolean;
};

function Example({ onHide, disabled }: ExampleProps) {
  const [theme, setTheme] = useState("light");
  const [isCompact, setCompact] = useState(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <Button>Actions</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuGroup>
          <DropdownMenuLabel>App</DropdownMenuLabel>
          <DropdownMenuItem asChild>
            <a href="https://devboard.example/apps/alpha">Open</a>
          </DropdownMenuItem>
          <DropdownMenuItem disabled>Refresh app</DropdownMenuItem>
          <DropdownMenuItem onSelect={onHide}>
            <EyeOffIcon />
            Hide app
            <DropdownMenuShortcut>H</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={isCompact} onCheckedChange={setCompact}>
          Compact
        </DropdownMenuCheckboxItem>
        <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** `hidden`, because a dialog hides the page from assistive technology. */
const trigger = () => screen.getByRole("button", { name: "Actions", hidden: true });
const item = (name: string) => screen.getByRole("menuitem", { name });

describe.each(THEMES)("DropdownMenu in the %s theme", (theme) => {
  it("arrow keys, Home and End", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    expect(trigger()).toHaveAttribute("aria-haspopup", "menu");

    trigger().focus();
    await user.keyboard("{ArrowDown}");
    expect(trigger()).toHaveAttribute("aria-expanded", "true");
    expect(item("Open")).toHaveFocus();

    // The disabled item is skipped.
    await user.keyboard("{ArrowDown}");
    expect(item("Hide app")).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("menuitemradio", { name: "Dark" })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitemradio", { name: "Light" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(item("Open")).toHaveFocus();
    await user.keyboard("co");
    expect(screen.getByRole("menuitemcheckbox", { name: "Compact" })).toHaveFocus();
  });

  it("Esc closes and returns focus", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.click(trigger());

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("every state renders, and axe finds nothing", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.click(trigger());

    expect(item("Refresh app")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitemradio", { name: "Light" })).toBeChecked();
    expect(screen.getByRole("menuitemcheckbox", { name: "Compact" })).not.toBeChecked();
    expect(focusOverrides(document.body)).toEqual([]);
    await expectNoAxeViolations(document.body);
  });
});

describe("DropdownMenu", () => {
  it("a label names its group", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.click(trigger());

    expect(screen.getByRole("group", { name: "App" })).toContainElement(item("Open"));
    expect(screen.getByRole("group", { name: "Theme" })).toContainElement(
      screen.getByRole("menuitemradio", { name: "Dark" }),
    );
  });

  it("choosing an item runs it and closes the menu", async () => {
    const user = userEvent.setup();
    const onHide = vi.fn();
    renderInTheme("light", <Example onHide={onHide} />);

    await user.click(trigger());
    await user.click(item("Hide app"));

    expect(onHide).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("checkbox and radio items keep their choice", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.click(trigger());
    await user.click(screen.getByRole("menuitemradio", { name: "Dark" }));
    await user.click(trigger());
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Compact" }));
    await user.click(trigger());

    expect(screen.getByRole("menuitemradio", { name: "Dark" })).toBeChecked();
    expect(screen.getByRole("menuitemcheckbox", { name: "Compact" })).toBeChecked();
  });

  it("a disabled trigger opens neither with the pointer nor with the keyboard", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example disabled />);

    await user.click(trigger());
    trigger().focus();
    await user.keyboard("{Enter}{ArrowDown}");

    expect(trigger()).toBeDisabled();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("A dialog opened from a menu item", () => {
  function WithDialog() {
    const [isOpen, setOpen] = useState(false);
    return (
      <main tabIndex={-1}>
        <Example onHide={() => setOpen(true)} />
        <Dialog open={isOpen} onOpenChange={setOpen}>
          <DialogContent closeLabel="Close">
            <DialogTitle>Shortcuts</DialogTitle>
          </DialogContent>
        </Dialog>
      </main>
    );
  }

  it("takes focus from the closing menu and gives it back to the menu button", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <WithDialog />);
    await user.click(trigger());
    await user.click(item("Hide app"));

    // Radix returns focus to the menu button in a timer. The dialog must win.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Shortcuts" })).toContainElement(
      document.activeElement as HTMLElement,
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger()).toHaveFocus());
  });
});

describe("The page around an open menu", () => {
  it("stays there for assistive technology", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.click(trigger());

    expect(screen.getByRole("button", { name: "Actions" })).toBeInTheDocument();
  });

  it("an item can keep the menu open", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example onHide={(event) => event.preventDefault()} />);
    await user.click(trigger());

    await user.click(item("Hide app"));

    expect(item("Hide app")).toHaveFocus();
  });

  it("a press outside closes the menu but not the dialog around it", async () => {
    const user = userEvent.setup();
    renderInTheme(
      "light",
      <Dialog defaultOpen>
        <DialogContent closeLabel="Close">
          <DialogTitle>Sync</DialogTitle>
          <Example />
        </DialogContent>
      </Dialog>,
    );
    await user.click(trigger());

    await user.click(document.querySelector("[data-slot=dialog-overlay]") as Element);

    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Sync" })).toBeInTheDocument();
  });
});
