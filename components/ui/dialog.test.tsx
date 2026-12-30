import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Component, createRef, type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Button } from "./button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  type DialogContentProps,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  type DialogProps,
  DialogTitle,
  DialogTrigger,
} from "./dialog";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

function Example({ size, onCloseAutoFocus, ...props }: DialogProps & Partial<DialogContentProps>) {
  return (
    <main tabIndex={-1}>
      <Dialog {...props}>
        <DialogTrigger asChild>
          <Button>Shortcuts</Button>
        </DialogTrigger>
        <DialogContent closeLabel="Close" size={size} onCloseAutoFocus={onCloseAutoFocus}>
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Every key and its action</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <input aria-label="Filter" />
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Done</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <button type="button">Behind</button>
    </main>
  );
}

const trigger = () => screen.getByRole("button", { name: "Shortcuts" });
const dialog = () => screen.getByRole("dialog", { name: "Keyboard shortcuts" });
const scrim = () => document.querySelector("[data-slot=dialog-overlay]") as HTMLElement;

describe.each(THEMES)("Dialog in the %s theme", (theme) => {
  it("Esc closes and returns focus", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);

    await user.click(trigger());
    expect(dialog()).toHaveAccessibleDescription("Every key and its action");
    expect(screen.getByRole("textbox", { name: "Filter" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("focus stays inside a modal", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.click(trigger());

    const stops = [];
    for (let press = 0; press < 4; press += 1) {
      stops.push(document.activeElement);
      await user.tab();
    }
    expect(stops).toEqual([
      screen.getByRole("textbox", { name: "Filter" }),
      screen.getByRole("button", { name: "Done" }),
      screen.getByRole("button", { name: "Close" }),
      screen.getByRole("textbox", { name: "Filter" }),
    ]);

    // Nothing behind the dialog exists for assistive technology, and focus cannot go there.
    expect(screen.queryByRole("button", { name: "Behind" })).toBeNull();
    act(() => screen.getByRole("button", { name: "Behind", hidden: true }).focus());
    expect(dialog()).toContainElement(document.activeElement as HTMLElement);
  });

  it("a locked dialog cannot be closed", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderInTheme(theme, <Example locked defaultOpen onOpenChange={onOpenChange} />);

    await user.keyboard("{Escape}");
    await user.click(scrim());
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(dialog()).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    // Still a stop for Tab, so the keyboard always has a place.
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Done" })).toHaveAttribute("aria-disabled", "true");
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  });

  it("focus is visible", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.click(trigger());

    expect(focusOverrides(document.body)).toEqual([]);
  });

  it("axe finds nothing", async () => {
    renderInTheme(theme, <Example defaultOpen />);

    await expectNoAxeViolations(document.body);
  });
});

describe("Dialog", () => {
  it.each([
    ["a press on the scrim", scrim],
    ["the close button", () => screen.getByRole("button", { name: "Close" })],
    ["a button of the caller", () => screen.getByRole("button", { name: "Done" })],
  ])("%s closes it and returns focus", async (_, target) => {
    const user = userEvent.setup();
    renderInTheme("light", <Example />);
    await user.click(trigger());

    await user.click(target());

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("the lock also holds for a close button that is no Button", async () => {
    const user = userEvent.setup();
    renderInTheme(
      "light",
      <Dialog defaultOpen locked>
        <DialogContent closeLabel={null}>
          <DialogTitle>Title</DialogTitle>
          <DialogClose>Done</DialogClose>
        </DialogContent>
      </Dialog>,
    );

    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(screen.getByRole("dialog", { name: "Title" })).toBeInTheDocument();
  });

  it("can be closed again when the lock ends", async () => {
    const user = userEvent.setup();
    const { rerender } = renderInTheme("light", <Example defaultOpen locked />);
    rerender(<Example defaultOpen />);

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the caller can close a locked dialog", () => {
    const { rerender } = renderInTheme("light", <Example open locked />);
    rerender(<Example open={false} locked />);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("each size has its own width", () => {
    const widths = (["sm", "default", "lg"] as const).map((size) => {
      const { unmount } = renderInTheme("light", <Example defaultOpen size={size} />);
      const { className } = dialog();
      unmount();
      return className;
    });

    expect(new Set(widths).size).toBe(3);
  });

  it("has no close button when the caller says so", () => {
    renderInTheme(
      "light",
      <Dialog defaultOpen>
        <DialogContent closeLabel={null}>
          <DialogTitle className="sr-only">Command palette</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  describe("without its title", () => {
    class Boundary extends Component<{ children: ReactNode }, { message?: string }> {
      override state: { message?: string } = {};
      static getDerivedStateFromError = (error: Error) => ({ message: error.message });
      override render = () => this.state.message ?? this.props.children;
    }

    // React writes every caught error to the console.
    beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
    afterEach(() => void vi.restoreAllMocks());

    it("fails when it opens", () => {
      const { container } = render(
        <Boundary>
          <Dialog defaultOpen>
            <DialogContent closeLabel="Close">Text</DialogContent>
          </Dialog>
        </Boundary>,
      );

      expect(container).toHaveTextContent("needs a title");
    });

    it("does nothing while it is closed", () => {
      const { container } = render(
        <Boundary>
          <Dialog>
            <DialogContent closeLabel="Close">Text</DialogContent>
          </Dialog>
        </Boundary>,
      );

      expect(container).toBeEmptyDOMElement();
    });
  });
});

describe("Focus after closing", () => {
  function Controlled({ opener, disabled }: { opener: boolean; disabled?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <main tabIndex={-1}>
        {opener && (
          <button type="button" disabled={disabled} onClick={() => setOpen(true)}>
            Open
          </button>
        )}
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent closeLabel="Close">
            <DialogTitle>Title</DialogTitle>
          </DialogContent>
        </Dialog>
      </main>
    );
  }

  it("goes to the element that had it when there is no trigger", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Controlled opener />);
    await user.click(screen.getByRole("button", { name: "Open" }));

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.getByRole("button", { name: "Open" })).toHaveFocus());
  });

  it.each([
    ["is gone", <Controlled key="gone" opener={false} />],
    ["became disabled", <Controlled key="gone" opener disabled />],
  ])("goes to the main region when that element %s", async (_, next) => {
    const user = userEvent.setup();
    const { rerender } = renderInTheme("light", <Controlled key="gone" opener />);
    await user.click(screen.getByRole("button", { name: "Open" }));
    rerender(next);

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  });

  it("goes where the caller sends it", async () => {
    const user = userEvent.setup();
    renderInTheme(
      "light",
      <Example
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          screen.getByRole("button", { name: "Behind" }).focus();
        }}
      />,
    );
    await user.click(trigger());

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.getByRole("button", { name: "Behind" })).toHaveFocus());
  });
});

describe("Focus inside", () => {
  afterEach(() => void vi.restoreAllMocks());

  it("scrolls into view, because Radix moves it without scrolling", async () => {
    const user = userEvent.setup();
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderInTheme("light", <Example defaultOpen />);
    const first = screen.getByRole("textbox", { name: "Filter" });
    expect(scroll.mock.contexts).toEqual([first]);

    await user.tab({ shift: true });
    await user.tab();

    expect(first).toHaveFocus();
    expect(scroll.mock.contexts).toEqual([
      first,
      screen.getByRole("button", { name: "Close" }),
      first,
    ]);
    expect(scroll).toHaveBeenLastCalledWith({ block: "nearest" });
  });

  it("stays where it is after a press on the scrim of a locked dialog", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Example defaultOpen locked />);

    await user.click(scrim());

    expect(screen.getByRole("textbox", { name: "Filter" })).toHaveFocus();
  });
});

describe("Nested layers", () => {
  it("close one at a time", async () => {
    const user = userEvent.setup();
    renderInTheme(
      "light",
      <Dialog defaultOpen>
        <DialogContent closeLabel="Close">
          <DialogTitle>Outer</DialogTitle>
          <Popover>
            <PopoverTrigger>Help</PopoverTrigger>
            <PopoverContent aria-label="Inner">Text</PopoverContent>
          </Popover>
        </DialogContent>
      </Dialog>,
    );
    const help = screen.getByRole("button", { name: "Help" });

    await user.click(help);
    expect(screen.getByRole("dialog", { name: "Inner" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Inner" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Outer" })).toBeInTheDocument();
    await waitFor(() => expect(help).toHaveFocus());

    await user.click(help);
    await user.click(scrim());
    expect(screen.queryByRole("dialog", { name: "Inner" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Outer" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Two dialogs", () => {
  it("the scrim of the second one lies over the first", async () => {
    const user = userEvent.setup();
    renderInTheme(
      "light",
      <Dialog defaultOpen>
        <DialogContent closeLabel="Close">
          <DialogTitle>First</DialogTitle>
          <Dialog>
            <DialogTrigger>Open</DialogTrigger>
            <DialogContent closeLabel="Close">
              <DialogTitle>Second</DialogTitle>
            </DialogContent>
          </Dialog>
        </DialogContent>
      </Dialog>,
    );
    await user.click(screen.getByRole("button", { name: "Open" }));
    const isOverDialog = [...document.querySelectorAll("[data-slot=dialog-overlay]")].map(
      (element) => element.matches("[role$=dialog]~*"),
    );

    // The class works only where the first dialog is an earlier sibling. jsdom draws no layers.
    expect(isOverDialog).toEqual([false, true]);
    expect(scrim()).toHaveClass("[[role$=dialog]~&]:z-(--z-modal)");
  });
});

/** jsdom has no layout, so the test says when a size changed. */
function stubResizeObserver() {
  let resize: () => void = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  return () => act(() => resize());
}

describe("DialogBody", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("is a named stop for the keyboard only while it scrolls", () => {
    const resize = stubResizeObserver();
    const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(500);
    renderInTheme("light", <Example defaultOpen />);

    resize();
    const region = screen.getByRole("region", { name: "Keyboard shortcuts" });
    expect(region).toHaveAttribute("tabindex", "0");

    height.mockReturnValue(0);
    resize();
    expect(screen.queryByRole("region")).toBeNull();
    expect(region).not.toHaveAttribute("tabindex");
  });

  it("gives its element to the caller", () => {
    const ref = createRef<HTMLDivElement>();
    renderInTheme(
      "light",
      <Dialog defaultOpen>
        <DialogContent closeLabel="Close">
          <DialogTitle>Title</DialogTitle>
          <DialogBody ref={ref}>Text</DialogBody>
        </DialogContent>
      </Dialog>,
    );

    expect(ref.current).toHaveAttribute("data-slot", "dialog-body");
  });
});
