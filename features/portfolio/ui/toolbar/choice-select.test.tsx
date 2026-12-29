import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderInTheme } from "@/tests/helpers/theme";
import { ChoiceSelect } from "./choice-select";
import { loadChoiceMenu } from "./load-choice-menu";

vi.mock("./load-choice-menu");

type Part = Awaited<ReturnType<typeof loadChoiceMenu>>;
let part: PromiseWithResolvers<Part>;
beforeEach(() => {
  part = Promise.withResolvers<Part>();
  vi.mocked(loadChoiceMenu).mockReturnValue(part.promise);
});
const arrive = () =>
  act(async () => {
    part.resolve(await import("./choice-menu"));
    await part.promise;
  });
/** Longer than the control waits after the focus has left it. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

const onChoose = vi.fn<(value: string) => void>();
function Example() {
  const [value, setValue] = useState("a");
  return (
    <>
      <ChoiceSelect
        label="Sort by"
        value={value}
        choices={[
          { value: "a", label: "First" },
          { value: "b", label: "Second" },
        ]}
        onChoose={(next) => {
          onChoose(next);
          setValue(next);
        }}
      />
      <button type="button">After</button>
    </>
  );
}
const control = () => screen.getByRole("combobox", { name: "Sort by" });
const show = () => {
  onChoose.mockClear();
  renderInTheme("light", <Example />);
};

describe("before the menu is there", () => {
  it("the control of the browser works, with the same name and choices", async () => {
    show();
    expect(control()).toBeInstanceOf(HTMLSelectElement);
    await userEvent.selectOptions(control(), "Second");
    expect(onChoose).toHaveBeenCalledExactlyOnceWith("b");
    expect(control()).toHaveValue("b");
  });

  it("it stays when the menu never arrives", async () => {
    show();
    await act(async () => {
      part.reject(new Error("offline"));
      await part.promise.catch(() => undefined);
    });
    await userEvent.selectOptions(control(), "Second");
    expect(control()).toHaveValue("b");
  });
});

describe("when the menu arrives", () => {
  it("it takes the place, keeps the choice and opens with the first click", async () => {
    show();
    await userEvent.selectOptions(control(), "Second");
    act(() => control().blur());
    await arrive();
    await settle();
    expect(control()).toBeInstanceOf(HTMLButtonElement);
    expect(control()).toHaveTextContent("Second");
    await userEvent.click(control());
    await userEvent.click(screen.getByRole("option", { name: "First" }));
    expect(onChoose).toHaveBeenLastCalledWith("a");
  });

  it("it waits while the control has the focus, and comes when the focus has left", async () => {
    show();
    act(() => control().focus());
    const before = control();
    await arrive();
    expect(control()).toBe(before);
    expect(before).toHaveFocus();
    await userEvent.tab();
    await settle();
    expect(control()).toBeInstanceOf(HTMLButtonElement);
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
  });

  it("it waits while the control is pressed, also in a browser that gives it no focus", async () => {
    show();
    const before = control();
    fireEvent.pointerDown(before);
    await arrive();
    expect(control()).toBe(before);
    fireEvent.change(before, { target: { value: "b" } });
    await settle();
    expect(control()).toBeInstanceOf(HTMLButtonElement);
    expect(control()).toHaveTextContent("Second");
  });

  it("it waits when the focus comes back at once, as with a click on the focused control", async () => {
    show();
    act(() => control().focus());
    const before = control();
    await arrive();
    act(() => {
      before.blur();
      before.focus();
    });
    await settle();
    expect(control()).toBe(before);
    expect(before).toHaveFocus();
  });

  it("it waits when only the window lost the focus", async () => {
    show();
    act(() => control().focus());
    const before = control();
    await arrive();
    fireEvent.blur(before);
    await settle();
    expect(control()).toBe(before);
    expect(before).toHaveFocus();
  });
});
