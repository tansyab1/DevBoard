import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RefreshCwIcon } from "lucide-react";
import { describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Button } from "./button";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import { Kbd } from "./kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

function Example() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon" aria-label="Refresh">
          <RefreshCwIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        Refresh <Kbd>R</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}

const trigger = () => screen.getByRole("button", { name: "Refresh" });
const surface = () => document.querySelector("[data-slot=tooltip-content]") as HTMLElement;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.each(THEMES)("Tooltip in the %s theme", (theme) => {
  it("focus shows it at once, and Esc closes it while focus stays", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    expect(screen.queryByRole("tooltip")).toBeNull();

    await user.tab();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Refresh R");
    expect(trigger()).toHaveAccessibleDescription("Refresh R");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(trigger()).toHaveFocus();
  });

  it("axe finds nothing, and no class changes the focus style", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.tab();

    expect(focusOverrides(document.body)).toEqual([]);
    await expectNoAxeViolations(document.body);
  });
});

describe("Tooltip", () => {
  it("shows on hover after 300 ms and not before", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);

    await user.hover(trigger());
    await wait(150);
    expect(screen.queryByRole("tooltip")).toBeNull();

    expect(await screen.findByRole("tooltip")).toBeInTheDocument();
  });

  it("stays while the pointer is on it, and Esc closes it there too", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.hover(trigger());
    await screen.findByRole("tooltip");

    await user.hover(surface());
    await wait(400);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("a press on its trigger hides it", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.hover(trigger());
    await screen.findByRole("tooltip");

    await user.click(trigger());

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("Esc closes the tooltip before the dialog around it", async () => {
    const user = userEvent.setup();
    renderInTheme(
      "light",
      <Dialog defaultOpen>
        <DialogContent closeLabel={null}>
          <DialogTitle>Sync</DialogTitle>
          <Example />
        </DialogContent>
      </Dialog>,
    );
    await user.hover(trigger());
    await screen.findByRole("tooltip");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Sync" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
