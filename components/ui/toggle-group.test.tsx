import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { ToggleGroup, ToggleGroupItem, type ToggleGroupProps } from "./toggle-group";

const VARIANTS = ["default", "outline"] as const;
const SIZES = ["sm", "default"] as const;

const items = ["All", "Issues", "PRs"].map((name) => (
  <ToggleGroupItem key={name} value={name}>
    {name}
  </ToggleGroupItem>
));

function Filter({
  children = items,
  ...props
}: Partial<Extract<ToggleGroupProps, { type: "single" }>>) {
  return (
    <ToggleGroup aria-label="Type" {...props} type="single">
      {children}
    </ToggleGroup>
  );
}

const radio = (name: string) => screen.getByRole("radio", { name });

describe.each(THEMES)("ToggleGroup in the %s theme", (theme) => {
  it("every variant and size reaches the items", () => {
    renderInTheme(
      theme,
      <>
        {VARIANTS.flatMap((variant) =>
          SIZES.map((size) => (
            <Filter key={`${variant} ${size}`} variant={variant} size={size}>
              {items[0]}
            </Filter>
          )),
        )}
      </>,
    );

    const looks = screen.getAllByRole("radio").map((item) => item.className);
    expect(looks).toHaveLength(4);
    expect(new Set(looks).size).toBe(4);
  });

  it("keyboard follows the APG pattern", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderInTheme(theme, <Filter defaultValue="Issues" onValueChange={onValueChange} />);
    expect(screen.getByRole("radiogroup", { name: "Type" })).toBeInTheDocument();

    await user.tab();
    expect(radio("Issues")).toHaveFocus();
    for (const [key, target] of [
      ["ArrowRight", "PRs"],
      ["ArrowRight", "All"],
      ["ArrowLeft", "PRs"],
      ["Home", "All"],
      ["End", "PRs"],
    ] as const) {
      await user.keyboard(`{${key}}`);
      await waitFor(() => expect(radio(target)).toHaveFocus());
    }
    // Moving does not select: a filter would load again with each step (accessibility.md §3).
    expect(onValueChange).not.toHaveBeenCalled();

    await user.keyboard(" ");
    expect(radio("PRs")).toBeChecked();
    expect(radio("Issues")).not.toBeChecked();
    await user.keyboard("{Home}");
    await waitFor(() => expect(radio("All")).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(onValueChange.mock.calls).toEqual([["PRs"], ["All"]]);

    await user.tab();
    expect(document.body).toHaveFocus();
  });

  it("a single choice cannot be emptied", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderInTheme(theme, <Filter defaultValue="Issues" onValueChange={onValueChange} />);

    await user.click(radio("Issues"));
    await user.keyboard(" {Enter}");

    expect(radio("Issues")).toBeChecked();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("invalid state is linked with aria-describedby", () => {
    renderInTheme(
      theme,
      <>
        <Filter aria-invalid aria-describedby="message" />
        <p id="message">Choose a type.</p>
      </>,
    );

    const group = screen.getByRole("radiogroup", { name: "Type" });
    expect(group).toBeInvalid();
    expect(group).toHaveAccessibleDescription("Choose a type.");
  });

  it("disabled items are skipped", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderInTheme(
      theme,
      <ToggleGroup type="single" aria-label="Type" onValueChange={onValueChange}>
        <ToggleGroupItem value="a">All</ToggleGroupItem>
        <ToggleGroupItem value="b" disabled>
          Issues
        </ToggleGroupItem>
        <ToggleGroupItem value="c">PRs</ToggleGroupItem>
      </ToggleGroup>,
    );

    await user.tab();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(radio("PRs")).toHaveFocus());
    await user.click(radio("Issues"));

    expect(onValueChange).not.toHaveBeenCalled();
    expect(radio("Issues")).toBeDisabled();
  });

  it("focus is visible and axe finds nothing", async () => {
    const { container } = renderInTheme(
      theme,
      <>
        <Filter defaultValue="All" />
        <Filter aria-label="Off" variant="outline" disabled />
        <ToggleGroup type="multiple" aria-label="Several" defaultValue={["All", "PRs"]}>
          {items}
        </ToggleGroup>
      </>,
    );

    expect(focusOverrides(container)).toEqual([]);
    await expectNoAxeViolations(container);
  });
});

describe("ToggleGroup", () => {
  it("several choices can all be taken back", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderInTheme(
      "light",
      <ToggleGroup
        type="multiple"
        aria-label="Several"
        defaultValue={["All"]}
        onValueChange={onValueChange}
      >
        {items}
      </ToggleGroup>,
    );

    await user.click(screen.getByRole("button", { name: "PRs" }));
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.click(screen.getByRole("button", { name: "PRs" }));

    expect(onValueChange.mock.calls).toEqual([[["All", "PRs"]], [["PRs"]], [[]]]);
  });

  it("still calls the onClick of an item", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderInTheme(
      "light",
      <Filter defaultValue="All">
        <ToggleGroupItem value="All" onClick={onClick}>
          All
        </ToggleGroupItem>
      </Filter>,
    );

    await user.click(radio("All"));

    expect(onClick).toHaveBeenCalledOnce();
  });
});
