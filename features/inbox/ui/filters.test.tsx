import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countFilters, NO_FILTERS, parseFilters, writeFilters } from "./filters/filters";
import {
  answer,
  askedFor,
  BOARD,
  CLI,
  itemsOf,
  openAddress,
  pageOf,
  show,
  startOf,
} from "@/tests/fixtures/inbox-screen";

vi.mock("@/platform/http/client", { spy: true });
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

beforeEach(() => openAddress());

const toolbar = () => within(screen.getByRole("group", { name: "Filters" }));
const typeOf = (name: string) => toolbar().getByRole("radio", { name });

describe("the filters in the address", () => {
  it("reads and writes every filter, and keeps what it does not know", () => {
    const filters = { app: CLI.id, type: "pull_request", first: true, dismissed: true } as const;
    const written = writeFilters("?utm=1", filters);

    expect(written).toBe(`?utm=1&app=${CLI.id}&type=pull_request&first=true&dismissed=true`);
    expect(parseFilters(written)).toEqual(filters);
    expect(countFilters(filters)).toBe(4);
    expect(writeFilters(written, NO_FILTERS)).toBe("?utm=1");
    expect(writeFilters("?type=issue", NO_FILTERS)).toBe("");
  });

  it.each([
    "?app=cli-tool",
    "?app=%00",
    `?app=${CLI.id}&app=${CLI.id}`,
    "?type=PRs",
    "?type=issue&type=pull_request",
    "?first=1",
    "?dismissed=yes",
    "?type=%E0%A4%A",
  ])("an unknown value counts as missing: %s", (search) => {
    expect(parseFilters(search)).toEqual(NO_FILTERS);
  });

  it("the ID of an app does not depend on its case", () => {
    expect(parseFilters(`?app=${CLI.id.toUpperCase()}`).app).toBe(CLI.id);
  });
});

describe("the controls", () => {
  it("filters are in the URL, combine, and are asked from the API", async () => {
    answer(() => pageOf(itemsOf(1)));
    await show();

    await userEvent.click(typeOf("PRs"));
    await userEvent.click(toolbar().getByRole("switch", { name: "First-time contributors only" }));
    await userEvent.click(toolbar().getByRole("button", { name: "App All apps" }));
    const dialog = await screen.findByRole("dialog", { name: "App" });
    await userEvent.type(within(dialog).getByRole("combobox", { name: "Find an app" }), "cli");
    expect(within(dialog).getAllByRole("option")).toHaveLength(1);
    await userEvent.keyboard("{Enter}");

    expect(window.location.search).toBe(`?app=${CLI.id}&type=pull_request&first=true`);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(toolbar().getByRole("button", { name: "App cli-tool" })).toHaveFocus(),
    );
    await waitFor(() =>
      expect(askedFor()).toContainEqual({
        ...{ app: CLI.id, type: "pull_request", first: true, dismissed: false, limit: 50 },
      }),
    );
  });

  it("opens the apps with the arrow key, says when none is found, closes with Escape", async () => {
    await show();
    const app = toolbar().getByRole("button", { name: "App All apps" });
    act(() => app.focus());
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.type(await screen.findByRole("combobox", { name: "Find an app" }), "zzz");
    expect(screen.getByText("No apps found.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(app).toHaveFocus());
    expect(window.location.search).toBe("");
  });

  it.each(["c", "cli-tool"])(
    "a text that arrives in one go finds the app too: %s",
    async (text) => {
      await show();
      await userEvent.click(toolbar().getByRole("button", { name: "App All apps" }));
      await userEvent.click(await screen.findByRole("combobox", { name: "Find an app" }));
      await userEvent.paste(text);
      expect(await screen.findByRole("option", { name: /cli-tool/, selected: true })).toBeVisible();
      await userEvent.keyboard("{Enter}");
      expect(window.location.search).toBe(`?app=${CLI.id}`);
    },
  );

  it("the best match comes first", async () => {
    const other = { ...CLI, id: BOARD.id, name: "a-clear-licence" };
    await show({ ...startOf(), apps: [other, CLI] });
    await userEvent.click(toolbar().getByRole("button", { name: "App All apps" }));
    await userEvent.type(await screen.findByRole("combobox", { name: "Find an app" }), "cli");
    const names = screen.getAllByRole("option").map((option) => option.textContent);
    expect(names).toEqual([expect.stringMatching(/^cli-tool/), expect.stringMatching(/^a-clear/)]);
  });

  it("marks the chosen app, and takes it back with 'All apps'", async () => {
    openAddress(`?app=${CLI.id}`);
    answer(() => pageOf());
    await show(startOf(pageOf(), { ...NO_FILTERS, app: CLI.id }));
    await userEvent.click(toolbar().getByRole("button", { name: "App cli-tool" }));
    const chosen = await screen.findByRole("option", { name: /cli-tool/ });
    expect(chosen).toHaveAttribute("aria-checked", "true");
    const all = screen.getByRole("option", { name: "All apps" });
    expect(all).toHaveAttribute("aria-checked", "false");
    await userEvent.click(all);
    expect(window.location.search).toBe("");
  });

  it("shows the filters of the address at once, and follows Back and Forward", async () => {
    openAddress("?type=issue");
    answer(({ type }) => pageOf(itemsOf(type ? 1 : 3)));
    await show(startOf(pageOf(itemsOf(1)), { ...NO_FILTERS, type: "issue" }));
    expect(typeOf("Issues")).toBeChecked();

    await userEvent.click(typeOf("All"));
    expect(await screen.findByText("3 items")).toBeVisible();
    act(() => window.history.back());
    await waitFor(() => expect(typeOf("Issues")).toBeChecked());
    expect(screen.getByText("1 item")).toBeVisible();
    act(() => window.history.forward());
    await waitFor(() => expect(typeOf("All")).toBeChecked());
  });

  it("an app that nobody knows does no harm, and can be taken back", async () => {
    const other = "0197a2f0-0000-7000-8000-00000000000f";
    openAddress(`?app=${other}`);
    await show(startOf(pageOf([]), { ...NO_FILTERS, app: other }));
    expect(toolbar().getByRole("button", { name: "App 1 app selected" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeVisible();
  });

  it("a sheet holds the same filters, with the count of those applied and of the items", async () => {
    openAddress("?type=issue");
    answer(() => pageOf(itemsOf(3)));
    await show(startOf(pageOf(itemsOf(2)), { ...NO_FILTERS, type: "issue" }));

    await userEvent.click(screen.getByRole("button", { name: "Filters, 1 applied" }));
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    await userEvent.click(
      within(sheet).getByRole("switch", { name: "First-time contributors only" }),
    );
    expect(window.location.search).toBe("?type=issue&first=true");
    await userEvent.click(await within(sheet).findByRole("button", { name: "Show 3 items" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Filters, 2 applied" })).toHaveFocus();
  });
});
