import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster, toast } from "@/components/ui/sonner";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { useSignOut } from "./sign-out";

const { leaveOwnerPages } = vi.hoisted(() => ({
  leaveOwnerPages: vi.fn<(address: string) => void>(),
}));
vi.mock("@/lib/leave-owner-pages", () => ({ leaveOwnerPages }));

const answers = vi.fn<typeof fetch>();
beforeEach(() => {
  // Sonner removes a dismissed toast in a timer that nothing can clear, not even unmounting. A real one
  // could fire after the file has ended, without a `window`. The time still passes by itself.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  answers.mockReset();
  vi.stubGlobal("fetch", answers);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  act(() => toast.dismiss());
  cleanup();
  // Drops the timers that are left.
  vi.useRealTimers();
});

const Example = () => {
  const { signOut, isPending } = useSignOut();
  return (
    <button type="button" aria-busy={isPending} onClick={() => void signOut()}>
      Leave
    </button>
  );
};
const open = () =>
  render(
    <IntlProvider messages={CATALOGUE}>
      <Example />
      <Toaster label="Notifications" closeLabel="Close" />
    </IntlProvider>,
  );
const press = () => userEvent.click(screen.getByRole("button", { name: "Leave" }));

const done = () => new Response(null, { status: 204 });
const refusal = (status: number, code: string) =>
  Response.json(
    { code, status, title: code, requestId: "0198f2c4-7d1e-7c3a-9b52-3f6a1c2d4e5f" },
    { status },
  );

describe("useSignOut", () => {
  it("ends the session, and only then leaves by a full page load", async () => {
    let end: (answer: Response) => void = () => {};
    answers.mockReturnValue(new Promise((resolve) => (end = resolve)));
    open();
    await press();

    expect(answers).toHaveBeenCalledExactlyOnceWith(
      "/api/v1/session",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(await screen.findByText("Signing out…")).toBeVisible();
    expect(screen.getByRole("button", { name: "Leave" })).toHaveAttribute("aria-busy", "true");
    expect(leaveOwnerPages).not.toHaveBeenCalled();

    act(() => end(done()));
    await waitFor(() => expect(leaveOwnerPages).toHaveBeenCalledExactlyOnceWith("/sign-in"));
    // The page is about to go, so nothing can be pressed again.
    expect(screen.getByRole("button", { name: "Leave" })).toHaveAttribute("aria-busy", "true");
  });

  it("two presses send one request", async () => {
    answers.mockReturnValue(new Promise(() => {}));
    open();
    await press();
    await press();

    expect(answers).toHaveBeenCalledOnce();
  });

  it("a session that has already ended leads to the sign-in page too", async () => {
    answers.mockResolvedValue(refusal(401, "unauthenticated"));
    open();
    await press();

    await waitFor(() => expect(leaveOwnerPages).toHaveBeenCalledExactlyOnceWith("/sign-in"));
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it.each([
    [403, "csrf_rejected", "Couldn't sign you out."],
    [
      429,
      "rate_limited",
      "Couldn't sign you out: too many requests. Wait a moment, then try again.",
    ],
    [500, "internal_error", "Couldn't sign you out."],
  ])("failure with Retry: %i keeps the owner on the page", async (status, code, text) => {
    answers.mockResolvedValueOnce(refusal(status, code)).mockResolvedValueOnce(done());
    open();
    await press();

    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByText("Signing out…")).toBeNull();
    expect(leaveOwnerPages).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Leave" })).toHaveAttribute("aria-busy", "false");

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(leaveOwnerPages).toHaveBeenCalledExactlyOnceWith("/sign-in"));
    expect(answers).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the network fails", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a proxy answers", () => Promise.resolve(new Response("Bad gateway", { status: 502 }))],
  ])("%s: the text claims neither, and Retry finds the session ended", async (_case, answer) => {
    answers.mockImplementationOnce(answer).mockResolvedValueOnce(refusal(401, "unauthenticated"));
    open();
    await press();

    expect(
      await screen.findByText(
        "Couldn't confirm that you're signed out. Check your connection, then try again.",
      ),
    ).toBeVisible();
    expect(leaveOwnerPages).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(leaveOwnerPages).toHaveBeenCalledExactlyOnceWith("/sign-in"));
  });
});
