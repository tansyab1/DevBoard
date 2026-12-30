import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Label } from "./label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  type SelectTriggerProps,
  SelectValue,
} from "./select";

type SortProps = ComponentProps<typeof Select> & { trigger?: SelectTriggerProps };

function Sort({ trigger, ...props }: SortProps) {
  return (
    <>
      <Label htmlFor="sort">Sort by</Label>
      <Select {...props}>
        <SelectTrigger id="sort" {...trigger}>
          <SelectValue placeholder="Choose an order" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="attention">Attention</SelectItem>
          <SelectItem value="name">Name</SelectItem>
          <SelectItem value="stars" disabled>
            Stars
          </SelectItem>
          <SelectItem value="activity">Last activity</SelectItem>
          <SelectItem value="release">Latest release</SelectItem>
        </SelectContent>
      </Select>
    </>
  );
}

/** The open list hides the rest of the page from assistive technology. */
const combobox = () => screen.getByRole("combobox", { hidden: true });
const option = (name: string) => screen.getByRole("option", { name });
const expectFocusOn = (name: string) => waitFor(() => expect(option(name)).toHaveFocus());

describe.each(THEMES)("Select in the %s theme", (theme) => {
  it("every size renders, closed and with a placeholder", () => {
    renderInTheme(theme, <Sort />);
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveTextContent("Choose an order");
    expect(combobox()).toHaveAttribute("aria-expanded", "false");
    expect(combobox()).toHaveClass("min-h-(--density-control-md)");

    renderInTheme(theme, <Sort trigger={{ size: "sm", id: "small" }} />);
    expect(screen.getAllByRole("combobox")[1]).toHaveClass("min-h-(--density-control-sm)");
  });

  it.each(["{ArrowDown}", "{ArrowUp}", "{Enter}", " "])("opens with the key '%s'", async (key) => {
    const user = userEvent.setup();
    renderInTheme(theme, <Sort defaultValue="name" />);

    await user.tab();
    await user.keyboard(key);

    await expectFocusOn("Name");
    expect(combobox()).toHaveAttribute("aria-expanded", "true");
    expect(option("Name")).toHaveAttribute("aria-selected", "true");
  });

  it("keyboard follows the APG pattern", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderInTheme(theme, <Sort defaultValue="name" onValueChange={onValueChange} />);

    await user.tab();
    await user.keyboard("{Enter}");
    await expectFocusOn("Name");
    await user.keyboard("{ArrowDown}");
    await expectFocusOn("Last activity"); // "Stars" is disabled
    await user.keyboard("{End}");
    await expectFocusOn("Latest release");
    await user.keyboard("{ArrowDown}");
    await expectFocusOn("Latest release");
    await user.keyboard("{Home}");
    await expectFocusOn("Attention");
    await user.keyboard("{ArrowUp}");
    await expectFocusOn("Attention");
    expect(onValueChange).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onValueChange.mock.calls).toEqual([["attention"]]);
    expect(combobox()).toHaveTextContent("Attention");
    expect(combobox()).toHaveFocus();
  });

  it("type-ahead moves in the open list and past equal beginnings", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Sort defaultValue="name" />);
    await user.tab();
    await user.keyboard("{Enter}");
    await expectFocusOn("Name");

    await user.keyboard("l");
    await expectFocusOn("Last activity");
    await user.keyboard("ate");
    await expectFocusOn("Latest release");
  });

  it("Escape closes the list, keeps the value and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderInTheme(theme, <Sort defaultValue="name" onValueChange={onValueChange} />);

    await user.tab();
    await user.keyboard("{Enter}");
    await expectFocusOn("Name");
    await user.keyboard("{End}");
    await expectFocusOn("Latest release");
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onValueChange).not.toHaveBeenCalled();
    expect(combobox()).toHaveTextContent("Name");
    expect(combobox()).toHaveFocus();
  });

  it("invalid state is linked with aria-describedby", () => {
    renderInTheme(
      theme,
      <>
        <Sort trigger={{ "aria-invalid": true, "aria-describedby": "message" }} />
        <p id="message">The order was not saved. Try again.</p>
      </>,
    );

    expect(combobox()).toBeInvalid();
    expect(combobox()).toHaveClass("aria-invalid:border-destructive");
    expect(combobox()).toHaveAccessibleDescription("The order was not saved. Try again.");
  });

  it("a disabled select does not open", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Sort disabled />);

    await user.tab();
    await user.keyboard("{Enter}");

    expect(combobox()).toBeDisabled();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("marks the selected option with a check mark, and only that one", () => {
    renderInTheme(theme, <Sort defaultOpen defaultValue="name" />);

    const marked = screen.getAllByRole("option").filter((item) => item.querySelector("svg"));
    expect(marked).toEqual([option("Name")]);
    expect(option("Name").querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("focus is visible, closed and open", () => {
    renderInTheme(theme, <Sort defaultOpen defaultValue="name" />);

    expect(focusOverrides(document.body)).toEqual([]);
  });

  it("axe finds nothing, closed and open", async () => {
    const { container, unmount } = renderInTheme(
      theme,
      <Sort defaultValue="name" trigger={{ "aria-invalid": true }} />,
    );
    await expectNoAxeViolations(container);
    unmount();

    renderInTheme(theme, <Sort defaultOpen defaultValue="name" />);
    await expectFocusOn("Name");
    await expectNoAxeViolations(document.body);
  });
});

describe("Select", () => {
  it("names a group of options by its label", () => {
    renderInTheme(
      "light",
      <Select defaultOpen>
        <SelectTrigger aria-label="Sort by">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel>Dates</SelectLabel>
            <SelectItem value="activity">Last activity</SelectItem>
          </SelectGroup>
          <SelectSeparator />
          <SelectItem value="name">Name</SelectItem>
        </SelectContent>
      </Select>,
    );

    const group = screen.getByRole("group", { name: "Dates" });
    expect(within(group).getAllByRole("option")).toHaveLength(1);
  });

  it("keeps the whole of a long text and adds no text of its own", () => {
    const long = "Nguyễn-Phạm/một-kho-lưu-trữ-có-tên-rất-dài-để-thử-việc-xuống-dòng";
    renderInTheme(
      "light",
      <Select defaultValue="long">
        <SelectTrigger aria-label="App">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="long">{long}</SelectItem>
        </SelectContent>
      </Select>,
    );

    expect(combobox().textContent).toBe(long);
    // It wraps, and the control grows with it.
    expect(combobox().className).not.toMatch(/truncate|(^|[\s:])h-/);
  });

  it("sends its value with a form and gives its trigger to the ref", () => {
    const ref = createRef<HTMLButtonElement>();
    const { container } = renderInTheme(
      "light",
      <form>
        <Sort name="sort" defaultValue="name" trigger={{ ref }} />
      </form>,
    );

    expect(new FormData(container.querySelector("form") ?? undefined).get("sort")).toBe("name");
    expect(ref.current).toBe(screen.getByLabelText("Sort by"));
  });
});
