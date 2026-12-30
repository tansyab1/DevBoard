import { screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Label } from "./label";
import { RadioGroup, RadioGroupItem, type RadioGroupProps } from "./radio-group";

function Scope(props: RadioGroupProps) {
  return (
    <RadioGroup aria-label="Repositories" {...props}>
      {["All", "Selected", "None"].map((name) => (
        <div key={name}>
          <RadioGroupItem id={name} value={name} />
          <Label htmlFor={name}>{name}</Label>
        </div>
      ))}
    </RadioGroup>
  );
}

function Themes(props: RadioGroupProps) {
  return (
    <RadioGroup aria-label="Theme" {...props}>
      {["Light", "Dark", "System"].map((name) => (
        <RadioGroupItem key={name} variant="tile" value={name} preview={<span>Aa</span>}>
          {name}
        </RadioGroupItem>
      ))}
    </RadioGroup>
  );
}

const radio = (name: string) => screen.getByRole("radio", { name });

/** Radix moves focus after the key event, and selects only while the key is still down. */
async function pressArrow(user: UserEvent, key: string, target: string) {
  await user.keyboard(`{${key}>}`);
  await waitFor(() => expect(radio(target)).toHaveFocus());
  await user.keyboard(`{/${key}}`);
}

describe.each(THEMES)("RadioGroup in the %s theme", (theme) => {
  it.each([
    ["default", Scope, ["All", "Selected", "None"]],
    ["tile", Themes, ["Light", "Dark", "System"]],
  ] as const)("keyboard follows the APG pattern (%s)", async (_, Group, names) => {
    const user = userEvent.setup();
    const [first, second, last] = names;
    renderInTheme(theme, <Group defaultValue={second} />);

    await user.tab();
    expect(radio(second)).toHaveFocus();

    await pressArrow(user, "ArrowDown", last);
    expect(radio(last)).toBeChecked();
    expect(radio(second)).not.toBeChecked();
    await pressArrow(user, "ArrowRight", first);
    expect(radio(first)).toBeChecked();
    await pressArrow(user, "ArrowUp", last);
    expect(radio(last)).toBeChecked();
    await pressArrow(user, "ArrowLeft", second);
    expect(radio(second)).toBeChecked();

    await user.tab();
    expect(document.body).toHaveFocus();
  });

  it("Tab reaches the first item and Space selects it when nothing is selected", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderInTheme(theme, <Scope onValueChange={onValueChange} />);

    await user.tab();
    expect(radio("All")).toHaveFocus();
    expect(radio("All")).not.toBeChecked();
    await user.keyboard(" ");

    expect(radio("All")).toBeChecked();
    expect(onValueChange.mock.calls).toEqual([["All"]]);
  });

  it("invalid state is linked with aria-describedby", () => {
    renderInTheme(
      theme,
      <>
        <Scope aria-invalid aria-describedby="message" />
        <p id="message">Choose which repositories to import.</p>
      </>,
    );

    const group = screen.getByRole("radiogroup", { name: "Repositories" });
    expect(group).toBeInvalid();
    expect(group).toHaveAccessibleDescription("Choose which repositories to import.");
  });

  it("shows the selected item with a dot, and only that one", () => {
    renderInTheme(
      theme,
      <>
        <Scope defaultValue="All" />
        <Themes defaultValue="Dark" />
      </>,
    );

    const withDot = screen
      .getAllByRole("radio")
      .filter((item) => item.querySelector("[data-slot=radio-group-indicator]"));
    expect(withDot).toEqual([radio("All"), radio("Dark")]);
  });

  it("disabled items are skipped", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderInTheme(
      theme,
      <RadioGroup aria-label="Density" defaultValue="a" onValueChange={onValueChange}>
        <RadioGroupItem value="a" aria-label="Compact" />
        <RadioGroupItem value="b" aria-label="Comfortable" disabled />
        <RadioGroupItem value="c" aria-label="Large" />
      </RadioGroup>,
    );

    await user.tab();
    await pressArrow(user, "ArrowDown", "Large");
    await user.click(radio("Comfortable"));

    expect(onValueChange.mock.calls).toEqual([["c"]]);
    expect(radio("Comfortable")).toBeDisabled();
  });

  it("focus is visible", () => {
    const { container } = renderInTheme(
      theme,
      <>
        <Scope defaultValue="All" />
        <Themes defaultValue="Dark" />
      </>,
    );

    expect(focusOverrides(container)).toEqual([]);
  });

  it("axe finds nothing", async () => {
    const { container } = renderInTheme(
      theme,
      <>
        <Scope defaultValue="All" aria-invalid />
        <Themes defaultValue="Dark" disabled />
      </>,
    );

    await expectNoAxeViolations(container);
  });
});

describe("RadioGroup", () => {
  it("selects through a label, which is dimmed with a disabled item", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Scope />);

    await user.click(screen.getByText("Selected"));

    expect(radio("Selected")).toBeChecked();
    expect(radio("Selected")).toHaveClass("peer");
  });

  it("names a tile by its text and hides the preview from assistive technology", () => {
    renderInTheme("light", <Themes />);

    expect(radio("Light")).toHaveAccessibleName("Light");
    expect(radio("Light")).toHaveTextContent("Aa");
  });
});
