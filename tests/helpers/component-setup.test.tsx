import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Command } from "cmdk";
import { Select } from "radix-ui";
import { expect, test } from "vitest";

test("a Radix select opens and takes a choice", async () => {
  const user = userEvent.setup();
  render(
    <Select.Root>
      <Select.Trigger aria-label="Sort">
        <Select.Value placeholder="None" />
      </Select.Trigger>
      <Select.Content>
        <Select.Item value="name">
          <Select.ItemText>Name</Select.ItemText>
        </Select.Item>
      </Select.Content>
    </Select.Root>,
  );

  await user.click(screen.getByRole("combobox", { name: "Sort" }));
  await user.click(screen.getByRole("option", { name: "Name" }));

  expect(screen.getByRole("combobox", { name: "Sort" })).toHaveTextContent("Name");
});

test("a cmdk list renders its items", () => {
  render(
    <Command label="Palette">
      <Command.Input />
      <Command.List>
        <Command.Item>Inbox</Command.Item>
      </Command.List>
    </Command>,
  );

  expect(screen.getByRole("option", { name: "Inbox" })).toBeInTheDocument();
});
