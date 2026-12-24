import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sessionCookie } from "@/features/auth/domain/session";
import { setCookie } from "@/features/auth/domain/cookie";
import { SIGNED_OUT_NOTICE } from "@/features/auth/ui/sign-in/notice";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { renderInTheme } from "@/tests/helpers/theme";
import SignInPage, { generateMetadata } from "./page";

const APP_URL = "https://devboard.test";
const { requestHeaders } = vi.hoisted(() => ({ requestHeaders: vi.fn<() => Promise<Headers>>() }));
vi.mock("next/headers", () => ({ headers: requestHeaders }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { CATALOGUE: messages } = await import("@/i18n/catalogue");
  const { LOCALE: locale } = await import("@/i18n/config");
  return {
    getTranslations: (namespace: "signIn") =>
      Promise.resolve(createTranslator({ locale, messages, namespace })),
  };
});
vi.mock("@/platform/config", () => ({ getConfig: () => ({ appUrl: APP_URL }) }));

type Query = Record<string, string | string[]>;

async function open(query: Query, cookie?: string) {
  requestHeaders.mockResolvedValue(new Headers(cookie === undefined ? {} : { cookie }));
  const page = await SignInPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve(query),
  });
  return renderInTheme("light", <IntlProvider messages={CATALOGUE}>{page}</IntlProvider>);
}
const pairOf = (setCookieLine: string) => setCookieLine.split(";")[0] ?? "";
const NOTICE_COOKIE = pairOf(
  setCookie(SIGNED_OUT_NOTICE.cookie, SIGNED_OUT_NOTICE.value, 60, APP_URL),
);

beforeEach(() => {
  document.body.focus();
});

describe("/sign-in", () => {
  it("has a title", async () => {
    await expect(generateMetadata()).resolves.toEqual({ title: "Sign in" });
  });

  it("shows the error after a broken sign-in", async () => {
    await open({ error: "sign_in_failed" });

    expect(screen.getByRole("alert")).toHaveTextContent(/^GitHub sign-in didn't complete\./);
  });

  it("no text of the address reaches the page", async () => {
    const text = "Call-555-0100";
    const { container } = await open({
      error: text,
      deleted: text,
      signedOut: text,
      error_description: text,
      [text]: text,
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.innerHTML).not.toContain(text);
  });

  it("the deleted notice shows for deleted=1", async () => {
    await open({ deleted: "1" });

    expect(screen.getByRole("status")).toHaveTextContent(/^All DevBoard data was deleted\./);
  });

  it("the signed-out-everywhere notice needs the notice cookie and the query", async () => {
    const shown = await open({ signedOut: "all" }, NOTICE_COOKIE);
    expect(screen.getByRole("status")).toHaveTextContent(/^You're signed out everywhere\./);
    shown.unmount();

    const faked = await open({ signedOut: "all" });
    expect(screen.queryByRole("status")).toBeNull();
    faked.unmount();

    await open({}, NOTICE_COOKIE);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("a session cookie changes nothing, because only `/` knows whether it is still valid", async () => {
    await open({}, pairOf(sessionCookie("a".repeat(43), APP_URL)));

    expect(screen.getByRole("link", { name: "Sign in with GitHub" })).toBeVisible();
  });
});
