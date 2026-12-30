import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, createEvent, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, test, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { PurgeDialog } from "./purge-dialog";

const { settings, common, problem } = CATALOGUE;
const TEXT = settings.purgeDialog;
const APP = { id: "0198f2c4-7d1e-7c3a-9b52-3f6a1c2d4e5f", owner: "octo", name: "one" };
const NEVER = () => new Promise<Response>(() => {});
const done = () => Promise.resolve(new Response(null, { status: 204 }));
const lost = () => Promise.reject(new TypeError("Failed to fetch"));
const refused = (status: number, code: string, headers?: HeadersInit) => () =>
  Promise.resolve(
    Response.json({ code, status, title: code, requestId: APP.id }, { status, headers }),
  );
const limited = refused(429, "rate_limited", { "Retry-After": "40" });
const LOST = refused(503, "result_unknown");

/** The answers in their order. A request without one never gets any. */
let answers: (() => Promise<Response>)[];
const send = vi.fn<typeof fetch>();
const onEnd = vi.fn();
const onClosed = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  answers = [];
  onEnd.mockReset();
  onClosed.mockReset();
  send.mockReset().mockImplementation((_, init) => {
    const answer = (answers.shift() ?? NEVER)();
    const stopped = new Promise<Response>((_resolve, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error)),
    );
    return Promise.race([answer, stopped]);
  });
  vi.stubGlobal("fetch", send);
  // The limit of the client is no timer that a test can move.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Too late", "TimeoutError")), ms);
    return controller.signal;
  });
});
afterEach(() => {
  // A dialog that goes tells it a moment later. No further: a request that nobody answers would then come to
  // its limit, and its repeat would count for the next test.
  cleanup();
  if (vi.isFakeTimers()) vi.advanceTimersByTime(1);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function open(theme: (typeof THEMES)[number] = "light") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderInTheme(
    theme,
    <QueryClientProvider client={client}>
      <IntlProvider messages={{ settings, common, problem }}>
        <PurgeDialog app={APP} onEnd={onEnd} onClosed={onClosed} />
      </IntlProvider>
    </QueryClientProvider>,
  );
}
const user = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string) => screen.getByRole("button", { name });
const dialog = () => screen.getByRole("alertdialog");
/** Presses "Purge data", and gives the answer time to arrive. */
async function confirm() {
  fireEvent.click(button("Purge data"));
  await pass(1);
}
/** The pause before each repeat. */
const REPEAT = 1_000;

describe("the dialog", () => {
  it("Cancel has focus, and it names what goes and what stays", () => {
    open();
    expect(dialog()).toHaveAccessibleName("Purge data for octo/one?");
    expect(dialog()).toHaveAccessibleDescription(TEXT.body);
    expect(button("Cancel")).toHaveFocus();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["Esc", "{Escape}"],
    ["Enter, which presses Cancel", "{Enter}"],
  ])("%s closes it without a change", async (_, key) => {
    open();
    await user().keyboard(key);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onClosed).toHaveBeenCalledOnce();
    expect(onEnd).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("a press beside it does nothing", () => {
    open();
    fireEvent.pointerDown(document.body);
    expect(dialog()).toBeVisible();
  });

  it.each(THEMES)("has no violation, and none with a message (%s)", async (theme) => {
    answers = [refused(503, "rolled_back")];
    vi.useRealTimers();
    open(theme);
    await expectNoAxeViolations(document.body);
    fireEvent.click(button("Purge data"));
    await screen.findByText(TEXT.notPurged);
    await expectNoAxeViolations(document.body);
  });
});

describe("the second press of a double tap on the button that opens it", () => {
  /** A finger or a mouse, unlike a key or a screen reader, counts its presses. */
  const press = async (madeAt = performance.now()) => {
    const click = createEvent.click(button("Purge data"), { detail: 1 });
    // The clock of jsdom is not that of the test.
    Object.defineProperty(click, "timeStamp", { value: madeAt });
    fireEvent(button("Purge data"), click);
    await pass(1);
  };

  it("does not confirm, and a press after it does", async () => {
    open();
    await press();
    await pass(300);
    await press();
    expect(send).not.toHaveBeenCalled();
    expect(button("Cancel")).toHaveFocus();
    await pass(300);
    await press();
    expect(send).toHaveBeenCalledOnce();
  });

  it("does not confirm either if a slow page handles it late", async () => {
    open();
    const madeAt = performance.now() + 250;
    await pass(900);
    await press(madeAt);
    expect(send).not.toHaveBeenCalled();
    await press();
    expect(send).toHaveBeenCalledOnce();
  });

  it("a key confirms at once", async () => {
    // The clock of jsdom is far ahead, and any key would seem late.
    vi.spyOn(Event.prototype, "timeStamp", "get").mockImplementation(() => performance.now());
    open();
    await user().keyboard("{Tab}{Enter}");
    expect(send).toHaveBeenCalledOnce();
  });
});

describe("while it runs", () => {
  it("is locked while pending, and a double click asks once", async () => {
    open();
    const purge = button("Purge data");
    fireEvent.click(purge);
    fireEvent.click(purge);
    await pass(0);

    const running = button("Purging…");
    expect(running).toHaveAttribute("aria-busy", "true");
    expect(running).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(/^Purging…$/);
    expect(button("Cancel")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button("Cancel"));
    await user().keyboard("{Escape}{Enter}");
    expect(dialog()).toBeVisible();
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(
      `/api/v1/apps/${APP.id}/purge`,
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("goes out also when the browser says that it is offline, so never later", async () => {
    onlineManager.setOnline(false);
    open();
    await confirm();
    const count = send.mock.calls.length;
    onlineManager.setOnline(true);
    expect(count).toBe(1);
  });

  it("closes once it is done", async () => {
    answers = [done];
    open();
    await confirm();
    expect(onEnd.mock.calls).toEqual([["purged"]]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it("tells the end also when the owner has left the page", async () => {
    answers = [lost, done];
    const { unmount } = open();
    await confirm();
    unmount();
    await pass(REPEAT);
    expect(onEnd.mock.calls).toEqual([["purged"]]);
  });
});

const EVENTS = [
  ["a lost connection", lost, 0],
  ["no answer for 15 seconds", NEVER, 15_000],
  ["503 result_unknown", LOST, 0],
  [
    "an answer that is not DevBoard's",
    () => Promise.resolve(new Response("Bad", { status: 502 })),
    0,
  ],
  ["500", refused(500, "internal_error"), 0],
] as const;

describe.each(EVENTS)("the answer is lost: %s", (_, event, wait) => {
  it("it stays locked, checks, and says nothing of the result", async () => {
    answers = [event];
    open();
    await confirm();
    if (wait > 0) {
      // The clock goes on by itself too, so not to the last millisecond.
      await pass(wait - 500);
      expect(screen.queryByText(TEXT.checking)).toBeNull();
      await pass(500);
    }
    expect(screen.getByRole("status")).toHaveTextContent(new RegExp(`^${TEXT.checking}$`));
    expect(screen.getByText(TEXT.checking)).toBeVisible();
    expect(button("Cancel")).toHaveAttribute("aria-disabled", "true");
    expect(button("Purging…")).toHaveFocus();
    expect(document.body).not.toHaveTextContent(/Nothing was purged|Data purged/);
    expect(onEnd).not.toHaveBeenCalled();

    await pass(REPEAT);
    expect(send).toHaveBeenCalledTimes(2);
    expect(new Set(send.mock.calls.map(([url]) => url)).size).toBe(1);
  });

  it("three repeats that end like this say that nobody knows", async () => {
    answers = [event, event, event, event, done];
    open();
    await confirm();
    for (let repeat = 0; repeat < 4; repeat++) await pass(wait + REPEAT);

    expect(send).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("status")).toHaveTextContent(`${TEXT.unknown}Check again`);
    expect(document.body).not.toHaveTextContent(/Nothing was purged|Data purged/);
    expect(onEnd.mock.calls).toEqual([["unknown"]]);
  });
});

describe("the repeat gives a result", () => {
  beforeEach(() => {
    answers = [lost, lost];
    open();
  });
  const repeat = async (answer: () => Promise<Response>) => {
    answers.push(answer);
    await confirm();
    await pass(2 * REPEAT);
  };

  test.each([
    ["204", done],
    ["404, because the app is gone", refused(404, "not_found")],
  ])("%s is the normal success", async (_, answer) => {
    await repeat(answer);
    expect(onEnd.mock.calls).toEqual([["purged"]]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(send).toHaveBeenCalledTimes(3);
  });

  test("409: the app is visible again, and there is nothing to try", async () => {
    await repeat(refused(409, "app_visible"));
    expect(screen.getByText(TEXT.visibleAgain).closest("[data-slot=alert]")).toHaveFocus();
    expect(onEnd.mock.calls).toEqual([["visible"]]);
    expect(screen.getAllByRole("button").map((one) => one.textContent)).toEqual(["Close"]);
    fireEvent.click(button("Close"));
    await pass(1);
    expect(onClosed).toHaveBeenCalledOnce();
  });

  test("503 rolled_back: nothing was purged", async () => {
    await repeat(refused(503, "rolled_back"));
    expect(screen.getByText(TEXT.notPurged).closest("[data-slot=alert]")).toHaveFocus();
    expect(onEnd.mock.calls).toEqual([["rolledBack"]]);
  });

  test("429: waits as long as it says, and that is none of the 3 repeats", async () => {
    answers = [lost, limited, lost, limited, lost, done];
    await confirm();
    await pass(REPEAT);
    expect(send).toHaveBeenCalledTimes(2);
    await pass(39_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(screen.getByText(TEXT.checking)).toBeVisible();
    await pass(1_500);
    expect(send).toHaveBeenCalledTimes(3);
    await pass(45_000);
    expect(onEnd.mock.calls).toEqual([["purged"]]);
    expect(send).toHaveBeenCalledTimes(6);
  });

  test("429 without an end: it stops, and nobody knows", async () => {
    answers = [lost, ...Array.from({ length: 20 }, () => limited)];
    await confirm();
    await pass(10 * 60_000);
    expect(onEnd.mock.calls).toEqual([["unknown"]]);
    expect(send.mock.calls.length).toBeLessThan(8);
  });

  test("a refusal of the repeat says nothing about the first request", async () => {
    answers.push(refused(403, "csrf_rejected"), lost);
    await confirm();
    await pass(3 * REPEAT);
    expect(screen.getByRole("status")).toHaveTextContent(TEXT.unknown);
  });
});

describe("after it has ended without a purge", () => {
  it("Try again asks from the start", async () => {
    answers = [refused(503, "rolled_back"), done];
    open();
    await confirm();
    expect(screen.getByRole("status")).toHaveTextContent(`${TEXT.notPurged}Try again`);
    expect(screen.queryByRole("button", { name: "Purge data" })).toBeNull();
    expect(button("Cancel")).toBeEnabled();

    answers = [NEVER];
    fireEvent.click(button("Try again"));
    await pass(0);
    expect(button("Purging…")).toHaveFocus();
    expect(screen.queryByText(TEXT.notPurged)).toBeNull();
    expect(screen.queryByText(TEXT.checking)).toBeNull();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("Check again starts the 3 repeats again", async () => {
    answers = [lost, lost, lost, lost, lost, lost, lost];
    open();
    await confirm();
    await pass(3 * REPEAT);
    fireEvent.click(button("Check again"));
    await pass(0);
    expect(screen.getByText(TEXT.checking)).toBeVisible();
    await pass(3 * REPEAT);
    expect(send).toHaveBeenCalledTimes(7);
    expect(screen.getByText(TEXT.unknown).closest("[data-slot=alert]")).toHaveFocus();

    answers = [refused(404, "not_found")];
    fireEvent.click(button("Check again"));
    await pass(REPEAT);
    expect(onEnd).toHaveBeenLastCalledWith("purged");
  });

  it.each([
    [429, "rate_limited", ["Cancel", "Try again"]],
    // Gone by another tab, or because the access was revoked: this purge did not do it.
    [404, "not_found", ["Close"]],
    [403, "csrf_rejected", ["Close"]],
  ] as const)("a first answer of %i says what it means", async (status, code, buttons) => {
    answers = [refused(status, code)];
    open();
    await confirm();
    expect(screen.getByRole("status")).toHaveTextContent(problem[code]);
    expect(document.body).not.toHaveTextContent(/Nothing was purged|Data purged/);
    const names = screen.getAllByRole("button").map((one) => one.textContent);
    expect(names.toSorted()).toEqual(buttons);
    expect(send).toHaveBeenCalledOnce();
  });

  it("without a session it says nothing, because the page is being left", async () => {
    answers = [refused(401, "unauthenticated")];
    open();
    await confirm();
    expect(onEnd).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("never says that nothing was purged without rolled_back", async () => {
    for (const answer of [LOST, refused(500, "internal_error"), refused(429, "rate_limited")]) {
      answers = [answer, LOST, LOST, LOST];
      const { unmount } = open();
      await confirm();
      await pass(3 * REPEAT);
      expect(document.body).not.toHaveTextContent("Nothing was purged");
      unmount();
    }
  });
});
