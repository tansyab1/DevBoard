import { screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Button } from "./button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  matchScore,
} from "./command";
import { Skeleton } from "./skeleton";

type App = { id: string; name: string; topics?: string[]; disabled?: boolean };

const APPS: App[] = [
  { id: "1", name: "Alpha" },
  { id: "2", name: "Café Zürich", topics: ["coffee"] },
  { id: "3", name: "Locked", disabled: true },
  { id: "4", name: "Заметки" },
  { id: "5", name: "東京アプリ" },
];

function Palette({ apps = APPS, onSelect }: { apps?: App[]; onSelect?: (id: string) => void }) {
  return (
    <Command label="Search apps and actions">
      <CommandInput placeholder="App, screen or action" />
      <CommandList label="Results">
        <CommandEmpty>No results</CommandEmpty>
        <CommandGroup heading="Apps">
          {apps.map(({ id, name, topics, disabled }) => (
            <CommandItem
              key={id}
              value={id}
              keywords={[name, ...(topics ?? [])]}
              disabled={disabled}
              onSelect={onSelect}
            >
              {name}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Go to">
          <CommandItem value="go-overview" keywords={["Overview"]}>
            Overview<CommandShortcut>G O</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

const input = () => screen.getByRole("combobox", { name: "Search apps and actions" });
const names = () => screen.queryAllByRole("option").map((option) => option.textContent);
const active = () => {
  const id = input().getAttribute("aria-activedescendant");
  return id ? document.getElementById(id)?.textContent : undefined;
};

describe.each(THEMES)("Command in the %s theme", (theme) => {
  it("arrow keys, Home and End", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderInTheme(theme, <Palette onSelect={onSelect} />);
    await user.click(input());
    expect(input()).toHaveAttribute("aria-expanded", "true");
    expect(input()).toHaveAttribute(
      "aria-controls",
      screen.getByRole("listbox", { name: "Results" }).id,
    );
    await waitFor(() => expect(active()).toBe("Alpha"));

    await user.keyboard("{ArrowDown}{ArrowDown}");
    // The disabled option is skipped, and focus never leaves the field.
    expect(active()).toBe("Заметки");
    expect(input()).toHaveFocus();
    await user.keyboard("{End}");
    expect(active()).toBe("OverviewG O");
    await user.keyboard("{Home}");
    expect(active()).toBe("Alpha");
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Alpha");

    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("1");
  });

  it("axe finds nothing with results, without results and while loading", async () => {
    const user = userEvent.setup();
    const { unmount } = renderInTheme(theme, <Palette />);
    expect(focusOverrides(document.body)).toEqual([]);
    await expectNoAxeViolations(document.body);

    await user.type(input(), "qqqq");
    expect(names()).toEqual([]);
    expect(screen.getByText("No results")).toBeVisible();
    expect(input()).toHaveAttribute("aria-expanded", "false");
    expect(active()).toBeUndefined();
    await expectNoAxeViolations(document.body);
    unmount();

    renderInTheme(
      theme,
      <Command label="Search apps and actions">
        <CommandInput />
        <CommandList label="Results" aria-busy="true">
          <Skeleton variant="row" />
        </CommandList>
      </Command>,
    );
    await expectNoAxeViolations(document.body);
  });
});

describe("Command", () => {
  it.each([
    ["an accent that is not typed", "cafe zur", "Café Zürich"],
    ["an accent typed as two characters", "Cafe\u0301", "Café Zürich"],
    ["an accent that the name does not have", "älpha", "Alpha"],
    ["a keyword", "coffee", "Café Zürich"],
    ["Cyrillic in another case", "ЗАМЕТ", "Заметки"],
    ["Japanese", "東京", "東京アプリ"],
  ])("finds by %s", async (_, query, name) => {
    const user = userEvent.setup();
    renderInTheme("light", <Palette />);

    await user.type(input(), query);

    expect(names()).toEqual([name]);
    await waitFor(() => expect(active()).toBe(name));
  });

  it("keeps apart letters that differ only in a mark of their script", () => {
    // Hindi vowel signs and the Japanese voicing mark are letters, not accents.
    expect(matchScore("की", "का")).toBe(0);
    expect(matchScore("ガ", "カ")).toBeGreaterThan(0);
    expect(matchScore("カ", "ガ")).toBe(0);
  });

  it("does not find by the hidden value", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Palette />);

    await user.type(input(), "go-overview");

    expect(names()).toEqual([]);
  });

  it("puts the best match first and restores the order when the field is empty", async () => {
    const user = userEvent.setup();
    const apps = ["my-board", "dashboard", "board"].map((name) => ({ id: name, name }));
    renderInTheme("light", <Palette apps={apps} />);
    const all = [...apps.map(({ name }) => name), "OverviewG O"];
    expect(names()).toEqual(all);

    await user.type(input(), "board");
    expect(names()[0]).toBe("board");
    await waitFor(() => expect(active()).toBe("board"));

    await user.clear(input());
    expect(names()).toEqual(all);
    await waitFor(() => expect(active()).toBe("my-board"));
  });

  it.each([
    ["one letter", (user: UserEvent) => user.keyboard("z"), "Café Zürich", "2"],
    ["pasted text", (user: UserEvent) => user.paste("alpha"), "Alpha", "1"],
  ])("%s makes the best match active, and Enter chooses it", async (_, search, name, id) => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderInTheme("light", <Palette onSelect={onSelect} />);
    await user.click(input());
    // A second time too, after the field was empty again.
    for (const times of [1, 2]) {
      await search(user);
      await waitFor(() => expect(active()).toBe(name));
      expect(screen.getByRole("option", { selected: true })).toHaveTextContent(name);
      await user.keyboard("{Enter}");
      expect(onSelect).toHaveBeenCalledTimes(times);
      expect(onSelect).toHaveBeenLastCalledWith(id);

      await user.clear(input());
      await waitFor(() => expect(active()).toBe("Alpha"));
    }
  });

  it("leaves Ctrl K to the application", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Palette />);
    await user.click(input());
    await user.keyboard("{End}{Control>}k{/Control}");

    expect(active()).toBe("OverviewG O");
  });

  it("filters 200 apps", async () => {
    const user = userEvent.setup();
    const apps = Array.from({ length: 200 }, (_, index) => ({
      id: String(index),
      name: `app-${String(index).padStart(3, "0")}`,
    }));
    renderInTheme("light", <Palette apps={apps} />);
    expect(names()).toHaveLength(201);

    await user.type(input(), "app-199");

    expect(names()[0]).toBe("app-199");
  });
});

describe("CommandDialog", () => {
  function Example() {
    const [isOpen, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Search</Button>
        <CommandDialog open={isOpen} onOpenChange={setOpen} title="Command palette">
          <Palette />
        </CommandDialog>
      </>
    );
  }

  it.each(THEMES)("Esc closes and returns focus in the %s theme", async (theme) => {
    const user = userEvent.setup();
    renderInTheme(theme, <Example />);
    await user.click(screen.getByRole("button", { name: "Search" }));

    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
    expect(input()).toHaveFocus();
    await expectNoAxeViolations(document.body);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Search" })).toHaveFocus());
  });
});
