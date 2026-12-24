import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Input, SearchInput, type SearchInputProps } from "./input";

const SIZES = ["sm", "default"] as const;

function Search({ value: initial = "", ...props }: Partial<SearchInputProps>) {
  const [value, setValue] = useState(initial);
  return (
    <SearchInput
      aria-label="Filter apps"
      clearLabel="Clear search"
      value={value}
      onValueChange={setValue}
      {...props}
    />
  );
}

describe.each(THEMES)("Input in the %s theme", (theme) => {
  it("every variant and size renders", () => {
    renderInTheme(
      theme,
      <>
        {SIZES.map((size) => (
          <div key={size}>
            <Input size={size} aria-label={`Text ${size}`} />
            <Search size={size} aria-label={`Search ${size}`} />
          </div>
        ))}
      </>,
    );

    for (const name of ["Text", "Search"]) {
      const small = screen.getByLabelText(`${name} sm`);
      const normal = screen.getByLabelText(`${name} default`);
      expect(small).toHaveClass("h-(--density-control-sm)");
      expect(normal).toHaveClass("h-(--density-control-md)");
      for (const input of [small, normal]) {
        // Safari on iOS zooms into a field with less than 16 px.
        expect(input).toHaveClass("text-base", "md:text-sm");
        expect(input).not.toHaveAttribute("size");
      }
    }
  });

  it("disabled, read-only and invalid states", async () => {
    const user = userEvent.setup();
    renderInTheme(
      theme,
      <>
        <Input aria-label="Disabled" disabled defaultValue="a" />
        <Input aria-label="Read-only" readOnly defaultValue="b" />
        <Input aria-label="Interval" aria-invalid aria-describedby="message" defaultValue="c" />
        <p id="message">Interval must be 5 minutes or more.</p>
      </>,
    );

    await user.type(screen.getByLabelText("Disabled"), "x");
    await user.type(screen.getByLabelText("Read-only"), "x");

    expect(screen.getByLabelText("Disabled")).toHaveValue("a");
    expect(screen.getByLabelText("Disabled")).toBeDisabled();
    expect(screen.getByLabelText("Read-only")).toHaveValue("b");
    expect(screen.getByLabelText("Read-only")).toHaveFocus();
    expect(screen.getByLabelText("Interval")).toBeInvalid();
    expect(screen.getByLabelText("Interval")).toHaveClass("aria-invalid:border-destructive");
    expect(screen.getByLabelText("Interval")).toHaveAccessibleDescription(
      "Interval must be 5 minutes or more.",
    );
  });

  it("focus is visible", async () => {
    const user = userEvent.setup();
    const { container } = renderInTheme(
      theme,
      <>
        <Input aria-label="Name" />
        <Search value="cli" />
      </>,
    );

    await user.tab();
    expect(screen.getByLabelText("Name")).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("searchbox")).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Clear search" })).toHaveFocus();
    expect(focusOverrides(container)).toEqual([]);
  });

  it("axe finds nothing", async () => {
    const { container } = renderInTheme(
      theme,
      <>
        <Input aria-label="Name" />
        <Input aria-label="Interval" aria-invalid />
        <Input aria-label="Path" readOnly />
        <Input aria-label="Token" disabled />
        <Search shortcut={<kbd>/</kbd>} />
        <Search aria-label="Search" value="cli" />
      </>,
    );

    await expectNoAxeViolations(container);
  });
});

describe("SearchInput", () => {
  it("clears the text and returns focus to the field", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Search />);
    expect(screen.queryByRole("button")).toBeNull();

    await user.type(screen.getByRole("searchbox", { name: "Filter apps" }), "cli");
    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("searchbox")).toHaveFocus();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the shortcut only while it is empty, and hides it from assistive technology", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Search shortcut={<kbd>/</kbd>} />);
    expect(screen.getByText("/").closest("[aria-hidden=true]")).not.toBeNull();

    await user.type(screen.getByRole("searchbox"), "c");

    expect(screen.queryByText("/")).toBeNull();
  });

  it.each([{ disabled: true }, { readOnly: true }])("cannot be cleared with %o", (state) => {
    renderInTheme("light", <Search value="cli" {...state} />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("gives its field to the ref and still calls onChange", async () => {
    const user = userEvent.setup();
    const ref = createRef<HTMLInputElement>();
    const onChange = vi.fn();
    renderInTheme("light", <Search ref={ref} onChange={onChange} />);

    await user.type(screen.getByRole("searchbox"), "c");

    expect(ref.current).toBe(screen.getByRole("searchbox"));
    expect(onChange).toHaveBeenCalledOnce();
  });
});
