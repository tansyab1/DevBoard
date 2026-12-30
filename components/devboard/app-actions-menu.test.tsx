import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { AppActionsMenu, type AppActionsMenuProps } from "./app-actions-menu";

const { appActions, common } = CATALOGUE;
const LINKS: AppActionsMenuProps["app"]["links"] = [
  { type: "github", label: "Repository", url: "https://github.com/octo/app-1" },
  { type: "homepage", label: "Live site", url: "https://app-1.example" },
  { type: "custom", label: "Board", url: "https://github.com/orgs/octo/projects/1" },
  { type: "package", label: "@octo/app", url: "https://www.npmjs.com/package/@octo/app" },
  { type: "docs", label: "Bad", url: "javascript:alert(1)" },
];

function show(changes: Partial<AppActionsMenuProps> = {}, theme: "light" | "dark" = "light") {
  const props = {
    app: { owner: "octo", name: "app-1", links: LINKS },
    onHide: vi.fn(),
    ...changes,
  };
  renderInTheme(
    theme,
    <IntlProvider messages={{ appActions, common }}>
      <main>
        <AppActionsMenu {...props} />
      </main>
    </IntlProvider>,
  );
  return props;
}
const trigger = () => screen.getByRole("button", { name: "Actions for octo/app-1" });
const items = () => screen.getAllByRole("menuitem").map(({ textContent }) => textContent);

describe("AppActionsMenu", () => {
  it.each(THEMES)("has the groups Links and App, without purge, in the %s theme", async (theme) => {
    show({}, theme);
    await userEvent.setup().click(trigger());

    expect(
      within(screen.getByRole("group", { name: "App" })).getByRole("menuitem"),
    ).toHaveTextContent("Hide app");
    expect(
      within(screen.getByRole("group", { name: "Links" })).getAllByRole("menuitem"),
    ).toHaveLength(4);
    expect(screen.queryByText(/purge/i)).toBeNull();
    await expectNoAxeViolations(document.body);
  });

  it.each([
    ["a table", "row", ["size-(--density-control-xs)"]],
    [
      "the header of S3",
      "header",
      ["size-(--density-control-lg)", "md:size-(--density-control-sm)"],
    ],
  ] as const)("has the size of %s", (_name, context, sizes) => {
    show({ context });
    const classes = [...trigger().classList].filter((name) => /^(?:md:)?size-/.test(name));
    expect(classes).toEqual(sizes);
  });

  it("external items name their target, open a new tab, and only web addresses count", async () => {
    show();
    await userEvent.setup().click(trigger());

    expect(items()).toEqual([
      "Repository (opens GitHub)",
      "Live site (opens external site)",
      "Board (opens GitHub)",
      "Package @octo/app (opens external site)",
      "Hide app",
    ]);
    const item = screen.getByRole("menuitem", { name: /^Live site/ });
    expect(item).toHaveAttribute("href", "https://app-1.example");
    expect(item).toHaveAttribute("target", "_blank");
    expect(item).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("without a link there is no group for links", async () => {
    show({ app: { owner: "octo", name: "app-1", links: [] } });
    await userEvent.setup().click(trigger());

    expect(items()).toEqual(["Hide app"]);
    expect(screen.queryByRole("group", { name: "Links" })).toBeNull();
  });

  it("the menu shows the slot refresh-action: Refresh app, once something can do it", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    show({ onRefresh });
    await user.click(trigger());

    await user.click(screen.getByRole("menuitem", { name: "Refresh app" }));

    expect(onRefresh).toHaveBeenCalledOnce();
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("an app that syncs cannot be refreshed", async () => {
    show({ onRefresh: vi.fn(), isSyncing: true });
    await userEvent.setup().click(trigger());

    expect(screen.getByRole("menuitem", { name: "Refresh app" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("hides by keyboard alone, and leaves the focus where the hide has put it", async () => {
    const user = userEvent.setup();
    const next = document.body.appendChild(document.createElement("button"));
    const { onHide } = show({ onHide: vi.fn(() => void next.focus()) });
    trigger().focus();

    await user.keyboard("{Enter}{End}{Enter}");

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onHide).toHaveBeenCalledExactlyOnceWith(trigger());
    expect(next).toHaveFocus();
    next.remove();
  });

  it("Escape closes it and returns the focus, also after a hide that has failed", async () => {
    const user = userEvent.setup();
    show();
    await user.click(trigger());
    await user.click(screen.getByRole("menuitem", { name: "Hide app" }));
    await user.click(trigger());

    await user.keyboard("{Escape}");

    await waitFor(() => expect(trigger()).toHaveFocus());
  });
});
