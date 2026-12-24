import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./alert-dialog";
import { Button } from "./button";

/** The purge dialog of ux-spec.md S5: it stays open while the action runs and when it fails. */
function Purge({ run = () => Promise.resolve(true) }: { run?: () => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");

  const purge = async () => {
    setState("pending");
    const isDone = await run();
    setState(isDone ? "idle" : "failed");
    if (isDone) setOpen(false);
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen} locked={state === "pending"}>
      <AlertDialogTrigger asChild>
        <Button>Purge data…</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Purge data?</AlertDialogTitle>
          <AlertDialogDescription>This deletes all synced data.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogBody>
          <input aria-label="Login" />
          {state === "failed" && <p role="alert">Nothing was purged.</p>}
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            loading={state === "pending"}
            onClick={() => void purge()}
          >
            Purge data
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const trigger = () => screen.getByRole("button", { name: "Purge data…" });
const dialog = () => screen.getByRole("alertdialog", { name: "Purge data?" });
const cancel = () => screen.getByRole("button", { name: "Cancel" });
const confirm = () => screen.getByRole("button", { name: "Purge data" });
const scrim = () => document.querySelector("[data-slot=alert-dialog-overlay]") as HTMLElement;

describe.each(THEMES)("AlertDialog in the %s theme", (theme) => {
  it("Esc closes and returns focus, without the action", async () => {
    const user = userEvent.setup();
    const run = vi.fn(() => Promise.resolve(true));
    renderInTheme(theme, <Purge run={run} />);

    await user.click(trigger());
    expect(dialog()).toHaveAccessibleDescription("This deletes all synced data.");
    expect(cancel()).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(trigger()).toHaveFocus());
    expect(run).not.toHaveBeenCalled();
  });

  it("focus stays inside a modal", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Purge />);
    await user.click(trigger());

    await user.tab();
    expect(confirm()).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("textbox", { name: "Login" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(confirm()).toHaveFocus();
  });

  it("a locked dialog cannot be closed", async () => {
    const user = userEvent.setup();
    let finish: (isDone: boolean) => void = () => {};
    const run = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    renderInTheme(theme, <Purge run={run} />);
    await user.click(trigger());
    await user.type(screen.getByRole("textbox"), "maya-dev");
    await user.click(confirm());

    await user.keyboard("{Escape}");
    await user.click(scrim());
    await user.click(cancel());
    await user.click(confirm());
    expect(dialog()).toBeInTheDocument();
    expect(run).toHaveBeenCalledOnce();

    // The keyboard is not stuck: focus still moves between the controls.
    expect(confirm()).toHaveFocus();
    await user.tab({ shift: true });
    expect(cancel()).toHaveFocus();
    expect(cancel()).toHaveAttribute("aria-disabled", "true");

    // A failure keeps the dialog and the typed text, and it can be closed again.
    finish(false);
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was purged.");
    expect(screen.getByRole("textbox")).toHaveValue("maya-dev");
    await user.click(cancel());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("focus is visible", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Purge />);
    await user.click(trigger());

    expect(focusOverrides(document.body)).toEqual([]);
  });

  it("axe finds nothing", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Purge />);
    await user.click(trigger());

    await expectNoAxeViolations(document.body);
  });
});

describe("AlertDialog", () => {
  it("a press outside never closes it", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Purge />);
    await user.click(trigger());

    await user.click(scrim());

    expect(dialog()).toBeInTheDocument();
  });

  it("closes when the action has succeeded, and returns focus", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Purge />);
    await user.click(trigger());

    await user.click(confirm());

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(trigger()).toHaveFocus());
  });
});
