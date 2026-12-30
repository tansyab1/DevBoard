import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, type Theme, THEMES } from "@/tests/helpers/theme";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import { toast, Toaster } from "./sonner";

const action = (label: string, onClick = vi.fn()) => ({ label, onClick });

/** Sonner shows, changes and removes toasts in several timers, with a render between them. */
async function pass(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  for (let step = 0; step < 4; step += 1) await act(() => vi.advanceTimersByTimeAsync(100));
}

function renderToaster(theme: Theme = "light", children?: React.ReactNode) {
  return renderInTheme(
    theme,
    <>
      <main tabIndex={-1}>
        <button type="button">Page</button>
      </main>
      {children}
      <Toaster label="Notifications" closeLabel="Close" />
    </>,
  );
}

const region = () => screen.getByRole("region", { name: "Notifications" });
const page = () => screen.getByRole("button", { name: "Page", hidden: true });
const button = (name: string) => screen.getByRole("button", { name });
const pressAltT = () => fireEvent.keyDown(document, { altKey: true, code: "KeyT", key: "t" });
const inset = () => document.documentElement.style.getPropertyValue("--toast-inset");

beforeEach(() => void vi.useFakeTimers());

afterEach(async () => {
  toast.dismiss();
  await pass(1000);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(THEMES)("Sonner in the %s theme", (theme) => {
  it("error toasts stay", async () => {
    renderToaster(theme);
    toast.error("Couldn't hide alpha.", { action: action("Retry") });

    await pass(60 * 60 * 1000);

    expect(screen.getByText("Couldn't hide alpha.")).toBeInTheDocument();
    expect(button("Retry")).toBeInTheDocument();

    fireEvent.click(button("Close"));
    await pass(1000);
    expect(screen.queryByText("Couldn't hide alpha.")).toBeNull();
  });

  it("every kind renders, and axe finds nothing", async () => {
    renderToaster(theme);
    toast.success("Synced alpha");
    toast.info("Dismissed", { action: action("Undo") });
    toast.error("Couldn't sync", { action: action("Retry") });
    await pass(100);
    vi.useRealTimers();
    await expectNoAxeViolations(document.body);
    vi.useFakeTimers();

    toast.loading("Syncing");
    await pass(100);
    const kinds = [...document.querySelectorAll("[data-slot=toast]")].map((element) =>
      element.getAttribute("data-kind"),
    );
    expect(kinds).toEqual(["loading", "error", "info", "success"]);
  });
});

describe("Time on screen", () => {
  it.each([
    ["5 s", 5000, undefined],
    ["10 s with an action", 10_000, action("Undo")],
  ])("a success stays %s", async (_, ms, undo) => {
    renderToaster();
    toast.success("Done", { action: undo });

    await pass(ms - 1000);
    expect(screen.getByText("Done")).toBeInTheDocument();
    await pass(1500);
    expect(screen.queryByText("Done")).toBeNull();
  });

  it("stops while focus is in the toasts", async () => {
    renderToaster();
    toast.success("Hidden", { action: action("Undo") });
    await pass(9000);

    act(() => button("Undo").focus());
    await pass(60_000);
    expect(screen.getByText("Hidden")).toBeInTheDocument();

    act(() => button("Undo").blur());
    await pass(2000);
    expect(screen.queryByText("Hidden")).toBeNull();
  });

  it("stops while the page is hidden", async () => {
    renderToaster();
    toast.success("Hidden");
    await pass(100);

    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await pass(60_000);
    expect(screen.getByText("Hidden")).toBeInTheDocument();

    hidden.mockReturnValue(false);
    await pass(6000);
    expect(screen.queryByText("Hidden")).toBeNull();
  });

  it("stops while newer toasts hide it", async () => {
    renderToaster();
    toast.success("Oldest", { action: action("Undo") });
    await pass(100);
    const errors = ["1", "2", "3"].map((text) => toast.error(text, { action: action("Retry") }));
    await pass(100);
    // jsdom has no stylesheet, so the test says what the class does.
    const item = screen.getByText("Oldest").closest("li") as HTMLElement;
    expect(item).toHaveAttribute("data-visible", "false");
    expect(item).toHaveClass("data-[visible=false]:invisible");
    item.style.visibility = "hidden";

    await pass(60_000);
    expect(screen.getByText("Oldest")).toBeInTheDocument();

    errors.forEach((id) => toast.dismiss(id));
    item.style.visibility = "";
    await pass(11_000);
    expect(screen.queryByText("Oldest")).toBeNull();
  });

  it("a loading toast stays until its result takes its place", async () => {
    renderToaster();
    const id = toast.loading("Syncing");
    await pass(60_000);
    expect(screen.getByText("Syncing")).toBeInTheDocument();

    toast.success("Synced", { id });
    await pass(4000);
    expect(screen.queryByText("Syncing")).toBeNull();
    expect(screen.getByText("Synced")).toBeInTheDocument();
    await pass(2000);
    expect(screen.queryByText("Synced")).toBeNull();
  });
});

describe("Keyboard", () => {
  it("Alt+T goes to the newest toast, and Esc returns focus", async () => {
    renderToaster();
    toast.success("First", { action: action("Undo") });
    await pass(100);
    page().focus();

    act(() => void pressAltT());
    expect(screen.getByText("First").closest("li")).toHaveFocus();

    fireEvent.keyDown(document.activeElement as Element, { key: "Escape", code: "Escape" });
    expect(page()).toHaveFocus();
    expect(screen.getByText("First")).toBeInTheDocument();
  });

  it("the action runs once, closes the toast and returns focus first", async () => {
    renderToaster();
    const focused: (Element | null)[] = [];
    const undo = vi.fn(() => void focused.push(document.activeElement));
    toast.error("Other", { action: action("Retry") });
    toast.success("Hidden", { action: action("Undo", undo) });
    await pass(100);
    page().focus();
    act(() => void pressAltT());
    act(() => button("Undo").focus());

    fireEvent.click(button("Undo"));

    expect(undo).toHaveBeenCalledOnce();
    expect(focused).toEqual([page()]);
    await pass(1000);
    expect(screen.queryByText("Hidden")).toBeNull();
    expect(page()).toHaveFocus();
  });

  it("focus goes to the main region when the element before is gone", async () => {
    renderToaster();
    toast.success("Hidden");
    await pass(100);
    page().focus();
    act(() => void pressAltT());
    page().remove();

    fireEvent.click(button("Close"));

    expect(screen.getByRole("main")).toHaveFocus();
  });

  it("Tab goes on from the last toast, and Sonner does not pull focus back", async () => {
    renderToaster();
    const id = toast.success("Hidden");
    await pass(100);
    page().focus();
    act(() => void pressAltT());

    // What a browser does when Tab leaves the document.
    act(() => (document.activeElement as HTMLElement).blur());
    expect(document.body).toHaveFocus();

    toast.dismiss(id);
    await pass(1000);
    expect(document.body).toHaveFocus();
  });

  it("restores the focus outline that the styles of Sonner remove", async () => {
    renderToaster();
    toast.error("Failed", { action: action("Retry") });
    await pass(100);
    const restored = [
      "focus-visible:outline-2!",
      "focus-visible:outline-offset-2!",
      "focus-visible:outline-ring!",
    ];

    expect(screen.getByText("Failed").closest("li")).toHaveClass(...restored);
    expect(focusOverrides(document.body).filter((name) => !restored.includes(name))).toEqual([]);
  });
});

describe("Live region", () => {
  it("is polite and there before the first toast", async () => {
    renderToaster();
    expect(region()).toHaveAttribute("aria-live", "polite");

    toast.success("Synced");
    await pass(100);

    expect(region()).toHaveTextContent("Synced");
  });
});

describe("With an open dialog", () => {
  const open = (locked: boolean) =>
    renderToaster(
      "light",
      <Dialog defaultOpen locked={locked}>
        <DialogContent closeLabel="Close dialog">
          <DialogTitle>Sync</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

  it.each([false, true])("a press on a toast leaves it open (locked: %s)", async (locked) => {
    open(locked);
    const retry = vi.fn();
    toast.error("Couldn't sync", { action: action("Retry", retry) });
    await pass(100);
    const press = (element: Element) => {
      fireEvent.pointerDown(element);
      fireEvent.pointerUp(element);
      fireEvent.click(element);
    };
    // jsdom has no pointer capture, which Sonner uses for its swipe.
    Object.assign(Element.prototype, { setPointerCapture: () => {} });

    press(screen.getByText("Couldn't sync"));
    await pass(100);
    expect(screen.getByRole("dialog", { name: "Sync" })).toBeInTheDocument();

    press(button("Retry"));
    await pass(1000);
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.queryByText("Couldn't sync")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Sync" })).toBeInTheDocument();
  });

  it("the toasts are not hidden from assistive technology", async () => {
    open(false);
    toast.success("Synced");
    await pass(100);

    expect(region()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).toBeNull();
  });
});

describe("Space for the toasts", () => {
  it("is their height plus the distance to the edge, and ends with them", async () => {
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
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(50);
    renderToaster();
    expect(inset()).toBe("");
    const first = toast.error("1", { action: action("Retry") });
    toast.error("2", { action: action("Retry") });
    await pass(100);

    act(() => resize());
    expect(inset()).toBe("calc(108px + var(--space-4))");

    toast.dismiss(first);
    await pass(1000);
    expect(inset()).toBe("calc(50px + var(--space-4))");

    toast.dismiss();
    await pass(1000);
    expect(inset()).toBe("");
    vi.unstubAllGlobals();
  });

  it("a focused element under a new toast scrolls out from under it", async () => {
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
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderToaster();
    const place = (element: Element, top: number) =>
      vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 100, 40));
    toast.success("Synced");
    await pass(100);
    place(screen.getByText("Synced").closest("li") as Element, 100);
    page().focus();

    place(page(), 0);
    act(() => resize());
    expect(scroll).not.toHaveBeenCalled();

    place(page(), 80);
    act(() => resize());
    expect(scroll.mock.contexts).toEqual([page()]);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    vi.unstubAllGlobals();
  });
});
