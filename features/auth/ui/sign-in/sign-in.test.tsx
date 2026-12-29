import { act, createEvent, fireEvent, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import type { Notice } from "./notice";
import { SignIn } from "./sign-in";

const START = "/auth/github/start";
const HEADLINE = "Your whole portfolio, synced from git.";
const FAILED =
  "GitHub sign-in didn't complete. Try again — if it keeps failing, check that the GitHub App is installed for this instance.";
const DELETED =
  "All DevBoard data was deleted. To disconnect fully, uninstall the GitHub App in your GitHub settings.";
const SIGNED_OUT = "You're signed out everywhere. Every DevBoard session has ended.";

const page = (notice?: Notice) => (
  <IntlProvider messages={CATALOGUE}>
    <SignIn notice={notice} />
  </IntlProvider>
);
const signInLink = () => screen.getByRole("link", { name: "Sign in with GitHub" });

/** Presses the link. jsdom cannot follow it, so this says whether a browser would. */
function press(link: HTMLElement, init: MouseEventInit = {}): { isFollowed: boolean } {
  let isFollowed = false;
  const observe = (event: Event) => {
    isFollowed = !event.defaultPrevented;
    event.preventDefault();
  };
  window.addEventListener("click", observe, { once: true });
  fireEvent(link, createEvent.click(link, { button: 0, ...init }));
  return { isFollowed };
}

beforeEach(() => {
  document.body.focus();
});

describe.each(THEMES)("SignIn in the %s theme", (theme) => {
  it.each([undefined, "failed", "deleted", "signedOutEverywhere"] as const)(
    "has no axe violations with the notice %s",
    async (notice) => {
      const { container } = renderInTheme(theme, page(notice));

      expect(signInLink()).toBeVisible();
      await expectNoAxeViolations(container);
    },
  );
});

describe("SignIn", () => {
  it("names the page, what it is for and that nothing is written", () => {
    renderInTheme("light", page());

    const main = screen.getByRole("main");
    expect(within(main).getAllByRole("heading")).toHaveLength(1);
    expect(within(main).getByRole("heading", { level: 1, name: HEADLINE })).toBeVisible();
    expect(main).toHaveTextContent("Read-only access. DevBoard never writes to GitHub.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("the page shows the logo, and its heading stays the h1", () => {
    renderInTheme("light", page());

    const logo = screen.getByRole("img", { name: "DevBoard" });
    expect(logo).toHaveAttribute("viewBox", "0 0 1117 256");
    expect(logo.closest("a, h1, h2")).toBeNull();
    const heading = screen.getByRole("heading");
    expect(heading).toHaveAccessibleName(HEADLINE);
    expect(heading.tagName).toBe("H1");
    expect(logo.compareDocumentPosition(heading)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("the preview is hidden from assistive technology and has nothing to focus", () => {
    const { container } = renderInTheme("light", page());

    const preview = container.querySelector("[data-slot=product-preview]");
    expect(preview).toHaveAttribute("aria-hidden", "true");
    expect(preview?.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(preview?.querySelectorAll("a, button, input, [tabindex], [id]")).toHaveLength(0);
  });

  it("the sign-in is a plain link, which works without JavaScript and is never fetched early", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const host = document.createElement("div");
    host.innerHTML = renderToString(page());
    expect(host.querySelector(`a[href="${START}"]`)).toHaveTextContent("Sign in with GitHub");
    expect(host.querySelectorAll("script, link, form")).toHaveLength(0);

    renderInTheme("light", page());
    fireEvent.pointerEnter(signInLink());
    fireEvent.mouseOver(signInLink());
    act(() => signInLink().focus());
    fireEvent.touchStart(signInLink());

    expect(signInLink()).toHaveAttribute("href", START);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(document.head.querySelectorAll("link[rel=prefetch], script")).toHaveLength(0);
  });

  it("shows the redirecting state", () => {
    renderInTheme("light", page());
    const link = signInLink();

    expect(press(link)).toEqual({ isFollowed: true });

    // The same element, so the browser follows it and the focus stays.
    expect(link).toHaveTextContent("Redirecting to GitHub…");
    expect(link).toHaveAttribute("aria-busy", "true");
    expect(link).toHaveAttribute("aria-disabled", "true");
    expect(link.querySelector("svg")).toHaveClass("animate-spin");
    expect(press(link)).toEqual({ isFollowed: false });
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }])(
    "a press with %j opens another place, so this page does not wait",
    (init) => {
      renderInTheme("light", page());

      expect(press(signInLink(), init)).toEqual({ isFollowed: true });

      expect(signInLink()).not.toHaveAttribute("aria-busy");
    },
  );

  it("can be pressed again after the browser's way back", () => {
    renderInTheme("light", page());
    const link = signInLink();
    press(link);

    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: false }));
    expect(link).toHaveAttribute("aria-busy", "true");
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));

    expect(link).toHaveTextContent("Sign in with GitHub");
    expect(link).not.toHaveAttribute("aria-busy");
    expect(press(link)).toEqual({ isFollowed: true });
  });

  it("shows the error text", () => {
    renderInTheme("light", page("failed"));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(FAILED);
    expect(alert).toHaveAttribute("data-variant", "destructive");
    const position = alert.compareDocumentPosition(signInLink());
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("the deleted notice names the way to disconnect", () => {
    renderInTheme("light", page("deleted"));

    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent(DELETED);
    const link = within(notice).getByRole("link", {
      name: "Open GitHub App settings (opens GitHub)",
    });
    expect(link).toHaveAttribute("href", "https://github.com/settings/installations");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("the signed-out-everywhere notice has its text and no link", () => {
    renderInTheme("light", page("signedOutEverywhere"));

    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent(SIGNED_OUT);
    expect(within(notice).queryByRole("link")).toBeNull();
  });

  it("focus is on the heading", () => {
    renderInTheme("light", page());

    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it.each([
    ["failed", "alert"],
    ["deleted", "status"],
    ["signedOutEverywhere", "status"],
  ] as const)("a notice has the focus: %s", (notice, role) => {
    renderInTheme("light", page(notice));

    expect(screen.getByRole(role)).toHaveFocus();
  });

  it("the focus stays where the person already moved it", () => {
    const early = document.createElement("button");
    document.body.append(early);
    early.focus();

    renderInTheme("light", page("failed"));

    expect(early).toHaveFocus();
    early.remove();
  });
});
