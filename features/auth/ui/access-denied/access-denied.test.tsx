import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { RefusedAccount } from "@/features/auth/domain/attempt";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { AccessDenied } from "./access-denied";

const STRANGER: RefusedAccount = {
  login: "some-stranger",
  avatarUrl: "https://avatars.githubusercontent.com/u/77?v=4",
};

const page = (account?: RefusedAccount) => (
  <IntlProvider messages={CATALOGUE}>
    <AccessDenied account={account} />
  </IntlProvider>
);

const signInLink = () => screen.getByRole("link", { name: "Sign in with another account" });

describe.each(THEMES)("AccessDenied in the %s theme", (theme) => {
  it.each([STRANGER, undefined])("has no axe violations for %j", async (account) => {
    const { container } = renderInTheme(theme, page(account));

    expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoAxeViolations(container);
  });
});

describe("AccessDenied", () => {
  it("shows the login and the avatar of the refused person", () => {
    const { container } = renderInTheme("light", page(STRANGER));

    const main = screen.getByRole("main");
    expect(within(main).getByRole("heading")).toHaveTextContent(
      "This DevBoard belongs to another account",
    );
    expect(main).toHaveTextContent(
      "You signed in as @some-stranger. Only the instance owner can use it.",
    );
    expect(screen.getByText("@some-stranger").tagName).toBe("STRONG");
    const picture = container.querySelector("img");
    // Twice the size on the screen, for a sharp picture.
    expect(picture).toHaveAttribute("src", "https://avatars.githubusercontent.com/u/77?v=4&s=80");
    expect(picture).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(picture).toHaveAttribute("alt", "");
  });

  it("shows initials without a picture", () => {
    const { container } = renderInTheme("light", page({ ...STRANGER, avatarUrl: null }));

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-slot=avatar]")).toHaveTextContent("SS");
  });

  it("without an account it names nobody", () => {
    const { container } = renderInTheme("light", page());

    const main = screen.getByRole("main");
    expect(main).toHaveTextContent("Only the instance owner can use it.");
    expect(main).not.toHaveTextContent(/@|You signed in/);
    expect(container.querySelector("[data-slot=avatar]")).toBeNull();
  });

  it("the button asks for another account", () => {
    renderInTheme("light", page(STRANGER));

    expect(signInLink()).toHaveAttribute("href", "/auth/github/start?account=other");
  });

  it.each([STRANGER, undefined])("the button is the only link on the page for %j", (account) => {
    const { container } = renderInTheme("light", page(account));

    expect([...container.querySelectorAll("a, area, form, button")]).toEqual([signInLink()]);
    expect(container.innerHTML).not.toMatch(/github\.com/i);
    expect(Object.values(CATALOGUE.accessDenied)).not.toContain("What is DevBoard?");
  });

  it("starts the sign-in again with a plain link and the same loading state", () => {
    renderInTheme("light", page(STRANGER));
    const link = signInLink();

    window.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(link);

    expect(link).toHaveTextContent("Redirecting to GitHub…");
    expect(link).toHaveAttribute("aria-busy", "true");
  });

  it("focus is on the heading", () => {
    renderInTheme("light", page(STRANGER));

    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });
});
