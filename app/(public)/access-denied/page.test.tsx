import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { refusedCookie } from "@/features/auth/domain/attempt";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { renderInTheme } from "@/tests/helpers/theme";
import AccessDeniedPage, { generateMetadata } from "./page";

const APP_URL = "https://devboard.test";
const { requestHeaders } = vi.hoisted(() => ({ requestHeaders: vi.fn<() => Promise<Headers>>() }));
vi.mock("next/headers", () => ({ headers: requestHeaders }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { CATALOGUE: messages } = await import("@/i18n/catalogue");
  const { LOCALE: locale } = await import("@/i18n/config");
  return {
    getTranslations: (namespace: "accessDenied") =>
      Promise.resolve(createTranslator({ locale, messages, namespace })),
  };
});
vi.mock("@/platform/config", () => ({ getConfig: () => ({ appUrl: APP_URL }) }));

async function open(cookie?: string) {
  requestHeaders.mockResolvedValue(new Headers(cookie === undefined ? {} : { cookie }));
  const page = await AccessDeniedPage();
  renderInTheme("light", <IntlProvider messages={CATALOGUE}>{page}</IntlProvider>);
}

describe("/access-denied", () => {
  it("has a title", async () => {
    await expect(generateMetadata()).resolves.toEqual({ title: "Access denied" });
  });

  it("access denied shows the login from the cookie, or none: with the cookie", async () => {
    const account = {
      githubUserId: 77,
      login: "some-stranger",
      displayName: null,
      avatarUrl: null,
    };

    await open(refusedCookie(account, APP_URL).split(";")[0]);

    expect(screen.getByRole("main")).toHaveTextContent(
      "You signed in as @some-stranger. Only the instance owner can use it.",
    );
  });

  it.each([
    ["no cookie", undefined],
    ["a cookie that DevBoard did not write", "__Host-devboard_refused=owner"],
  ])("access denied shows the login from the cookie, or none: with %s", async (_case, cookie) => {
    await open(cookie);

    const main = screen.getByRole("main");
    expect(main).toHaveTextContent("This DevBoard belongs to another account");
    expect(main).toHaveTextContent("Only the instance owner can use it.");
    expect(main).not.toHaveTextContent(/@|You signed in/);
  });
});
