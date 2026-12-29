import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster, toast } from "@/components/ui/sonner";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import type { components } from "@/platform/http/api-types.gen";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { SyncSettings } from "./sync-settings";

type Schemas = components["schemas"];

const NOW = "2026-12-23T06:05:00Z";
const RESET = "2026-12-23T07:00:00Z";
const REST = { resource: "rest", limit: 6_500, used: 1_625, share: 0.25, resetAt: RESET } as const;
const LIMITS: Schemas["RateLimits"] = {
  ...{ state: "normal", tighter: REST, limits: [REST], resumesAt: null },
};
const settingsWith = (
  syncIntervalMinutes: 5 | 10 | 15,
  webhooks: Schemas["Settings"]["webhooks"] = { isConfigured: false, lastDeliveryAt: null },
): Schemas["Settings"] => ({
  ...{ syncIntervalMinutes, webhooks, includeForks: false, includeArchived: true },
});

const answer = (data: unknown) => Response.json({ data, meta: { serverTime: NOW } });
const refusal = (status = 500, code = "internal_error") =>
  Response.json(
    { code, status, title: code, requestId: "0198f2c4-7d1e-7c3a-9b52-3f6a1c2d4e5f" },
    { status },
  );
/** An answer that the test gives later. */
function later() {
  let give: (response: Response) => void = () => {};
  const promise = new Promise<Response>((resolve) => (give = resolve));
  return { promise, give: (response: Response) => act(() => give(response)) };
}

type Handler = (body: unknown) => Response | Promise<Response>;
/** `METHOD path`, each with its answers in order. The last one stays. */
let handlers: Record<"GET settings" | "PATCH settings" | "GET rate-limits", Handler[]>;
let calls: { name: string; body: unknown }[];
const patches = () => calls.filter(({ name }) => name === "PATCH settings").map(({ body }) => body);

beforeEach(() => {
  // Sonner removes a dismissed toast in a timer that nothing can clear. A fake `Intl` would hide the zone.
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: [
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
      "performance",
    ],
  });
  calls = [];
  handlers = {
    "GET settings": [() => answer(settingsWith(15))],
    "PATCH settings": [
      (body) => answer(settingsWith((body as Schemas["SettingsChange"]).syncIntervalMinutes)),
    ],
    "GET rate-limits": [() => answer(LIMITS)],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (address, init) => {
      const url = address as string;
      const name = `${init?.method} ${url.replace("/api/v1/", "")}` as keyof typeof handlers;
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ name, body });
      const [first] = handlers[name];
      if (handlers[name].length > 1) handlers[name].shift();
      if (!first) throw new Error(`No answer for ${name}`);
      return first(body);
    }),
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const options = new Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...options,
    timeZone: "Asia/Bangkok",
  });
});
afterEach(() => {
  act(() => toast.dismiss());
  cleanup();
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (content: ReactNode) => (
    <IntlProvider messages={CATALOGUE}>
      <QueryClientProvider client={client}>
        {/* An hour behind: the answers bring the time. */}
        <ServerClockProvider serverTime="2026-12-23T05:05:00Z">
          {content}
          <Toaster label="Notifications" closeLabel="Close" />
        </ServerClockProvider>
      </QueryClientProvider>
    </IntlProvider>
  );
  const view = render(page(<SyncSettings />));
  /** Another page of the owner, which has the same toasts. */
  return { ...view, leave: () => view.rerender(page(null)) };
}
/** The owner comes back to this tab, so the page reads again what it shows. */
const returnToTab = () => act(() => void window.dispatchEvent(new Event("visibilitychange")));
const callsOf = (wanted: string) => calls.filter(({ name }) => name === wanted);
const interval = () => screen.findByRole("combobox", { name: "Sync interval", hidden: true });
async function choose(name: string) {
  (await interval()).focus();
  await userEvent.keyboard("{Enter}");
  await userEvent.click(await screen.findByRole("option", { name }));
}
const FAILED = "Couldn't save the sync interval.";
/** Not those that are just leaving. */
const toastOf = (kind: "error" | "success") =>
  document.querySelector(`[data-removed=false] [data-slot=toast][data-kind=${kind}]`);
/** Each step of the way out starts in the render after the one before. */
async function untilToastsHaveLeft() {
  for (let step = 0; step < 5; step++) await act(() => vi.advanceTimersByTimeAsync(200));
}
const failureToast = () => toastOf("error");
const retrySaving = async () => {
  const button = failureToast()?.querySelector("button");
  if (!button) throw new Error("No toast with a button.");
  await userEvent.click(button);
};

describe("the interval", () => {
  it("interval saves at once and goes back on failure", async () => {
    const save = later();
    handlers["PATCH settings"] = [() => save.promise];
    open();
    expect(await interval()).toHaveTextContent(/^15 minutes$/);
    expect(await interval()).toHaveAccessibleDescription("Minimum 5 minutes");

    await choose("5 minutes");
    expect(await interval()).toHaveTextContent(/^5 minutes$/);
    expect(patches()).toEqual([{ syncIntervalMinutes: 5 }]);

    save.give(refusal());
    await waitFor(async () => expect(await interval()).toHaveTextContent(/^15 minutes$/));
    expect(await interval()).toBeInvalid();
    expect(await interval()).toHaveAccessibleDescription(`Minimum 5 minutes ${FAILED}`);
    expect(failureToast()).toHaveTextContent(FAILED);
  });

  it("Retry saves the same choice, and the error goes", async () => {
    handlers["PATCH settings"].unshift(() => refusal(429, "rate_limited"));
    open();
    await choose("10 minutes");
    await waitFor(() => expect(failureToast()).toBeInTheDocument());

    await retrySaving();

    await waitFor(async () => expect(await interval()).toHaveTextContent(/^10 minutes$/));
    expect(patches()).toEqual([{ syncIntervalMinutes: 10 }, { syncIntervalMinutes: 10 }]);
    expect(await interval()).toBeValid();
    expect(await interval()).toHaveAccessibleDescription("Minimum 5 minutes");
  });

  it("the choices are 5, 10 and 15 minutes", async () => {
    open();
    (await interval()).focus();
    await userEvent.keyboard("{Enter}");

    const options = await screen.findAllByRole("option");
    expect(options.map(({ textContent }) => textContent)).toEqual([
      "5 minutes",
      "10 minutes",
      "15 minutes",
    ]);
  });

  it("a second choice waits for the first, and the first one's failure says nothing", async () => {
    const [first, second] = [later(), later()];
    handlers["PATCH settings"] = [() => first.promise, () => second.promise];
    open();
    await choose("5 minutes");
    await choose("10 minutes");
    expect(patches()).toEqual([{ syncIntervalMinutes: 5 }]);

    first.give(refusal());
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(await interval()).toHaveTextContent(/^10 minutes$/);
    second.give(answer(settingsWith(10)));

    await waitFor(async () => expect(await interval()).toHaveTextContent(/^10 minutes$/));
    expect(failureToast()).toBeNull();
  });

  it("a choice that is saved while another one waits is not announced", async () => {
    const [first, second] = [later(), later()];
    handlers["PATCH settings"] = [() => first.promise, () => second.promise];
    open();
    await choose("5 minutes");
    await choose("10 minutes");

    first.give(answer(settingsWith(5)));
    await waitFor(() => expect(patches()).toHaveLength(2));
    await untilToastsHaveLeft();
    expect(toastOf("success")).toBeNull();
    second.give(answer(settingsWith(10)));

    await waitFor(() => expect(toastOf("success")).toBeInTheDocument());
  });

  it("when the second choice fails, the first one stays", async () => {
    handlers["PATCH settings"].push(() => refusal());
    open();
    await choose("5 minutes");
    await choose("10 minutes");

    await waitFor(() => expect(failureToast()).toBeInTheDocument());
    expect(await interval()).toHaveTextContent(/^5 minutes$/);
  });

  it("an older answer that comes later does not bring the old interval back", async () => {
    const old = later();
    handlers["GET settings"].push(() => old.promise);
    open();
    await interval();
    returnToTab();
    await waitFor(() =>
      expect(calls.filter(({ name }) => name === "GET settings")).toHaveLength(2),
    );
    await choose("5 minutes");
    await waitFor(() => expect(patches()).toHaveLength(1));

    old.give(answer(settingsWith(15)));
    await act(() => vi.advanceTimersByTimeAsync(100));

    expect(await interval()).toHaveTextContent(/^5 minutes$/);
  });

  it("an answer that got lost is checked: the choice was saved", async () => {
    handlers["PATCH settings"] = [() => Promise.reject(new TypeError("lost"))];
    handlers["GET settings"].push(() => answer(settingsWith(5)));
    open();
    await choose("5 minutes");

    await waitFor(() =>
      expect(calls.filter(({ name }) => name === "GET settings")).toHaveLength(2),
    );
    expect(await interval()).toHaveTextContent(/^5 minutes$/);
    expect(failureToast()).toBeNull();
  });

  it("an answer that got lost is checked: the choice was not saved", async () => {
    handlers["PATCH settings"] = [() => Promise.reject(new TypeError("lost"))];
    open();
    await choose("5 minutes");

    await waitFor(() => expect(failureToast()).toBeInTheDocument());
    expect(await interval()).toHaveTextContent(/^15 minutes$/);
  });

  it("a saved choice is announced", async () => {
    open();
    await choose("5 minutes");

    await waitFor(() => expect(toastOf("success")).toHaveTextContent("Sync interval saved."));
  });

  it("a new choice takes the old failure away, and its Retry with it", async () => {
    const save = later();
    handlers["PATCH settings"] = [() => refusal(), () => save.promise];
    open();
    await choose("5 minutes");
    await waitFor(() => expect(failureToast()).toBeInTheDocument());

    await choose("10 minutes");
    await waitFor(() => expect(failureToast()).toBeNull());
    save.give(answer(settingsWith(10)));

    await waitFor(() => expect(toastOf("success")).toBeInTheDocument());
    await untilToastsHaveLeft();
    expect(toastOf("success")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-slot=toast]")).toHaveLength(1);
  });

  it("a second failure right after the first one stays", async () => {
    handlers["PATCH settings"] = [() => refusal()];
    open();
    await choose("5 minutes");
    await waitFor(() => expect(failureToast()).toBeInTheDocument());

    await retrySaving();
    await untilToastsHaveLeft();

    expect(patches()).toHaveLength(2);
    expect(failureToast()).toHaveTextContent(FAILED);
    expect(document.querySelectorAll("[data-slot=toast]")).toHaveLength(1);
  });

  it("a failure after the page was left is still told, and its Retry works", async () => {
    const save = later();
    handlers["PATCH settings"].unshift(() => save.promise);
    const { leave } = open();
    await choose("5 minutes");
    leave();

    save.give(refusal());
    await waitFor(() => expect(failureToast()).toHaveTextContent(FAILED));
    await retrySaving();

    await waitFor(() => expect(toastOf("success")).toBeInTheDocument());
    expect(patches()).toEqual([{ syncIntervalMinutes: 5 }, { syncIntervalMinutes: 5 }]);
  });

  it("a choice made offline fails at once and does not look saved", async () => {
    open();
    await interval();
    onlineManager.setOnline(false);
    handlers["PATCH settings"] = [() => Promise.reject(new TypeError("offline"))];
    handlers["GET settings"] = [() => Promise.reject(new TypeError("offline"))];
    await choose("5 minutes");

    await waitFor(() => expect(failureToast()).toBeInTheDocument());
    expect(await interval()).toHaveTextContent(/^15 minutes$/);
  });
});

describe("the webhooks", () => {
  const show = async (webhooks: Schemas["Settings"]["webhooks"]) => {
    handlers["GET settings"] = [() => answer(settingsWith(15, webhooks))];
    open();
    await interval();
    return screen.getByRole("group", { name: "Webhooks" });
  };

  it("last delivery with a visible date", async () => {
    const region = await show({ isConfigured: true, lastDeliveryAt: "2026-12-23T06:03:00Z" });

    expect(region).toHaveTextContent(
      "Receiving webhooks — last delivery 2 min ago · 23 Dec 2026, 13:03 GMT+7",
    );
    expect(screen.getByText(/23 Dec 2026, 13:03 GMT\+7/)).toBeVisible();
  });

  it("a delivery that arrives while the page is open shows within a minute", async () => {
    const region = await show({ isConfigured: true, lastDeliveryAt: "2026-12-23T06:03:00Z" });
    const webhooks = { isConfigured: true, lastDeliveryAt: "2026-12-23T06:06:00Z" };
    handlers["GET settings"] = [() => answer(settingsWith(15, webhooks))];

    await act(() => vi.advanceTimersByTimeAsync(61_000));

    expect(region).toHaveTextContent("13:06 GMT+7");
  });

  it("webhooks not configured", async () => {
    const region = await show({ isConfigured: false, lastDeliveryAt: "2026-12-23T06:03:00Z" });

    expect(region).toHaveTextContent(
      "Webhooks not configured. Scheduled sync normally keeps data fresh within 15 minutes.",
    );
  });

  it("waiting for the first delivery", async () => {
    const region = await show({ isConfigured: true, lastDeliveryAt: null });

    expect(region).toHaveTextContent("Waiting for the first webhook delivery.");
  });

  it("nothing leads to a setup guide that does not exist", async () => {
    await show({ isConfigured: false, lastDeliveryAt: null });

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("Setup guide")).toBeNull();
  });
});

describe("loading and failures", () => {
  it("the titles are there at once, with skeletons in place of the values", async () => {
    handlers["GET settings"] = [() => later().promise];
    handlers["GET rate-limits"] = [() => later().promise];
    const { container } = open();

    expect(screen.getByRole("heading", { level: 2, name: "Sync" })).toBeVisible();
    for (const name of ["Sync interval", "Rate-limit budget", "Webhooks"]) {
      const region = screen.getByRole("group", { name });
      expect(region).toHaveAttribute("aria-busy", "true");
      expect(region.querySelector("[data-slot=skeleton]")).toBeInTheDocument();
    }
    await act(() => expectNoAxeViolations(container));
  });

  it("settings that cannot be read: each part says so, and Retry reads them again", async () => {
    handlers["GET settings"].unshift(() => refusal());
    const { container } = open();

    expect(await screen.findByText("Couldn't load your settings.")).toBeVisible();
    expect(screen.getByText("Couldn't load the webhook status.")).toBeVisible();
    expect(await screen.findByRole("progressbar")).toBeVisible();
    await act(() => expectNoAxeViolations(container));
    const [retry] = screen.getAllByRole("button", { name: "Retry" });
    if (!retry) throw new Error("No Retry.");
    await userEvent.click(retry);

    expect(screen.getByRole("group", { name: "Sync interval" })).toHaveFocus();
    expect(await interval()).toHaveTextContent(/^15 minutes$/);
    expect(screen.queryByText("Couldn't load the webhook status.")).toBeNull();
  });

  it("a budget that cannot be read is unavailable, and Try again reads it again", async () => {
    handlers["GET rate-limits"].unshift(() => refusal());
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    expect(screen.queryByText(/Budget unavailable/)).toBeNull();
  });

  it("while the budget keeps failing, the button and its focus stay", async () => {
    const poll = later();
    handlers["GET rate-limits"] = [() => refusal(), () => poll.promise];
    open();
    const button = await screen.findByRole("button", { name: "Try again" });
    act(() => button.focus());

    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(callsOf("GET rate-limits")).toHaveLength(2);
    expect(button).toHaveFocus();
    poll.give(refusal());
    await act(() => vi.advanceTimersByTimeAsync(100));

    expect(button).toHaveFocus();
    expect(screen.getByText(/Budget unavailable/)).toBeVisible();
  });

  it("while the settings keep failing, the buttons and the focus stay", async () => {
    const again = later();
    handlers["GET settings"] = [() => refusal(), () => again.promise];
    open();
    const [, button] = await screen.findAllByRole("button", { name: "Retry" });
    act(() => button?.focus());

    returnToTab();
    await waitFor(() => expect(callsOf("GET settings")).toHaveLength(2));
    expect(button).toHaveFocus();
    again.give(refusal());
    await act(() => vi.advanceTimersByTimeAsync(100));

    expect(button).toHaveFocus();
    expect(screen.getByText("Couldn't load your settings.")).toBeVisible();
  });

  it("offline from the start: the parts say so instead of loading for ever", async () => {
    onlineManager.setOnline(false);
    open();

    expect(await screen.findByText("Couldn't load your settings.")).toBeVisible();
    expect(screen.getByText(/Budget unavailable/)).toBeVisible();
  });

  it("a reading that fails later leaves the last one on the page", async () => {
    handlers["GET rate-limits"].push(() => refusal());
    open();
    await screen.findByRole("progressbar");

    await act(() => vi.advanceTimersByTimeAsync(61_000));

    expect(calls.filter(({ name }) => name === "GET rate-limits")).toHaveLength(2);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
  });

  it("no axe finding", async () => {
    const { container } = open();
    await interval();
    await screen.findByRole("progressbar");

    await act(() => expectNoAxeViolations(container));
  });
});
