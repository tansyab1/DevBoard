import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { type Connection, ConnectStep, LEFT_CONNECTED } from "./connect-step";
import { StepCard, Stepper } from "./stepper";

const { push, reloadWhenRestored } = vi.hoisted(() => ({
  push: vi.fn<(address: string) => void>(),
  reloadWhenRestored: vi.fn<() => () => void>(),
}));
vi.mock("next/navigation", () => {
  const router = { push };
  return { useRouter: () => router };
});
vi.mock("@/lib/leave-owner-pages", () => ({ reloadWhenRestored }));

const INSTALL = "https://github.com/apps/devboard-octo/installations/new";
const REGISTRATION = "https://github.com/settings/apps/devboard-octo";
const INSTALLATION = "https://github.com/settings/installations/42";
const ROUTER_STATE = "the state of the router";
const CHECKING = "Checking the installation…";
const NOT_FINISHED =
  "The GitHub App installation didn't finish. Retry, or install it from GitHub and return here.";
const TOO_MUCH =
  "DevBoard's GitHub App has more access than it needs. Syncing has stopped. Set its permissions back to read-only on GitHub.";
const SUSPENDED = "The GitHub App is suspended on GitHub, so DevBoard can't sync. Your data stays.";
const UNINSTALLED = "The GitHub App isn't installed, so DevBoard can't sync.";
const SYNC_ERROR = "DevBoard couldn't connect to GitHub";
const NOT_CHECKED = "Couldn't check the GitHub connection.";
const SETTINGS_LINK = "Open GitHub App settings (opens GitHub)";
const INSTALL_LINK = "Install GitHub App (read-only) (opens GitHub)";
/** The longest wait for a check, and then for one that changes nothing. */
const CHECK_MS = 30_000;
const RECHECK_MS = 15_000;

function connection(status: Connection["status"], change: Partial<Connection> = {}): Connection {
  const manageUrl = {
    not_installed: null,
    checking: null,
    connected: INSTALLATION,
    suspended: INSTALLATION,
    excess_permissions: REGISTRATION,
  }[status];
  const empty = { repositorySelection: null, grantedCount: 0, permissions: [] };
  return { status, ...empty, installUrl: INSTALL, manageUrl, lastSyncError: null, ...change };
}

const answer = (data: Connection, status = 200) =>
  Response.json({ data, meta: { serverTime: "2026-12-29T06:05:00Z" } }, { status });
const refusal = (status = 500, code = "internal_error") =>
  Response.json(
    { code, status, title: code, requestId: "0198f2c4-7d1e-7c3a-9b52-3f6a1c2d4e5f" },
    { status },
  );

/** What the API answers now. */
let state: () => Response | Promise<Response>;
let check: () => Response | Promise<Response>;
let calls: string[];
const count = (method: string) => calls.filter((call) => call.startsWith(method)).length;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  push.mockReset();
  reloadWhenRestored.mockReset().mockReturnValue(() => {});
  calls = [];
  state = () => answer(connection("not_installed"));
  check = () => answer(connection("checking"), 202);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (address, init) => {
      calls.push(`${init?.method} ${address as string}`);
      return init?.method === "POST" ? check() : state();
    }),
  );
});
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

const is = (status: Connection["status"], change?: Partial<Connection>) => {
  state = () => answer(connection(status, change));
};
/** With a little more, because an answer takes a moment and each wait for the next one begins after it. */
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms + 50));

/** The page as the server gives it. `initial: null` means that the server could not read the state. */
async function open(
  initial: Connection | null,
  {
    isReturn = false,
    isAgain = false,
    now = initial,
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  } = {},
) {
  window.history.replaceState(
    ROUTER_STATE,
    "",
    isReturn && !isAgain ? "/onboarding?step=connect" : "/onboarding",
  );
  if (now) state = () => answer(now);
  const page = (
    <IntlProvider messages={CATALOGUE}>
      <QueryClientProvider client={client}>
        <main>
          <h1>Set up DevBoard</h1>
          <Stepper current="connect" />
          <StepCard step="connect">
            <ConnectStep initial={initial} isReturn={isReturn} />
          </StepCard>
        </main>
      </QueryClientProvider>
    </IntlProvider>
  );
  const view = render(page);
  await wait(0);
  return { ...view, client };
}
const status = () => screen.getByRole("status");
const button = (name: string) => screen.getByRole("button", { name });
const checks = () => screen.queryByRole("button", { name: /Check again|^Retry$/ });
const press = (name: string) => userEvent.click(button(name));
const link = (name: string) => screen.getByRole("link", { name });

describe("what the owner agrees to", () => {
  it("lists the four read permissions", async () => {
    await open(connection("not_installed"));

    const items = within(screen.getByRole("list", { name: "Connect GitHub" })).getAllByRole(
      "listitem",
    );
    expect(items.map((item) => item.textContent)).toEqual([
      "MetadataRead",
      "ContentsRead",
      "IssuesRead",
      "Pull requestsRead",
    ]);
  });

  it("states the personal-account limit", async () => {
    await open(connection("not_installed"));

    expect(
      screen.getByText(
        "DevBoard reads repositories owned by your personal GitHub account. Organisation repositories aren't supported.",
      ),
    ).toBeVisible();
  });

  it("says why, after a press", async () => {
    await open(connection("not_installed"));
    expect(screen.queryByText("Open issues and how long they have waited.")).toBeNull();

    await press("Why these permissions?");

    expect(button("Why these permissions?")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Open issues and how long they have waited.")).toBeVisible();
  });

  it("offers the installation, in a new tab, and reports no failure before anyone tried", async () => {
    await open(connection("not_installed"));

    expect(link(INSTALL_LINK)).toHaveAttribute("href", INSTALL);
    expect(link(INSTALL_LINK)).toHaveAttribute("target", "_blank");
    expect(link(INSTALL_LINK)).toHaveAttribute("rel", "noopener noreferrer");
    expect(status()).toBeEmptyDOMElement();
    expect(checks()).toBeNull();
  });
});

describe("checking, failed and suspended states", () => {
  it("shows the check after the return, and then goes on to Scope once", async () => {
    await open(connection("checking"), { isReturn: true });
    expect(status()).toHaveTextContent(CHECKING);
    expect(button("Check again")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("link", { name: INSTALL_LINK })).toBeNull();

    is("connected");
    await wait(2_000);

    expect(push).toHaveBeenCalledExactlyOnceWith("/onboarding?step=scope");
    await wait(20_000);
    expect(push).toHaveBeenCalledOnce();
  });

  it("the installation did not finish: Retry looks again, and the link installs it", async () => {
    await open(connection("checking"), { isReturn: true });
    is("not_installed");
    await wait(2_000);
    expect(status()).toHaveTextContent(NOT_FINISHED);
    expect(link(INSTALL_LINK)).toBeVisible();

    await press("Retry");
    expect(status()).toHaveTextContent(CHECKING);
    expect(status()).not.toHaveTextContent(NOT_FINISHED);
    await wait(2_000);

    expect(status()).toHaveTextContent(NOT_FINISHED);
    expect(button("Retry")).toHaveFocus();
    expect(count("POST")).toBe(1);
  });

  it("says so too when the check had ended before the page came", async () => {
    await open(connection("not_installed"), { isReturn: true });

    expect(status()).toHaveTextContent(NOT_FINISHED);
  });

  it("a check without an end stops to turn, and a later run is still noticed", async () => {
    await open(connection("checking"), { isReturn: true });
    await wait(CHECK_MS - 500);
    expect(status()).toHaveTextContent(CHECKING);

    await wait(600);
    expect(status()).toHaveTextContent(NOT_CHECKED);
    expect(status()).not.toHaveTextContent(CHECKING);
    expect(button("Check again")).not.toHaveAttribute("aria-busy");
    const before = count("GET");
    await wait(30_000);
    expect(count("GET") - before).toBeLessThanOrEqual(3);

    is("connected");
    await wait(10_000);
    expect(push).toHaveBeenCalledOnce();
  });

  it("each new check has its whole time", async () => {
    await open(connection("checking"));
    await wait(CHECK_MS);

    await press("Check again");
    await wait(CHECK_MS - 500);
    expect(status()).toHaveTextContent(CHECKING);

    await wait(1_000);
    expect(status()).toHaveTextContent(NOT_CHECKED);
  });

  it("a suspended App: what it means, with the link to its installation", async () => {
    await open(connection("suspended"));

    expect(status()).toHaveTextContent(SUSPENDED);
    expect(link(SETTINGS_LINK)).toHaveAttribute("href", INSTALLATION);
    expect(screen.queryByRole("link", { name: INSTALL_LINK })).toBeNull();
  });

  it("too many permissions: the message with the link to the App settings", async () => {
    await open(connection("excess_permissions"));

    expect(status()).toHaveTextContent(TOO_MUCH);
    expect(link(SETTINGS_LINK)).toHaveAttribute("href", REGISTRATION);
    expect(link(SETTINGS_LINK)).toHaveAttribute("target", "_blank");
    expect(link(SETTINGS_LINK)).toHaveAttribute("rel", "noopener noreferrer");
  });

  it.each(["suspended", "excess_permissions"] as const)(
    "Check again while %s: the message stays, the wait ends by itself, and it is announced again",
    async (name) => {
      await open(connection(name));
      check = () => answer(connection(name), 202);
      const text = name === "suspended" ? SUSPENDED : TOO_MUCH;
      const before = screen.getByText(text);

      await press("Check again");
      expect(status()).toHaveTextContent(text);
      expect(status()).toHaveTextContent(CHECKING);
      expect(button("Check again")).toHaveAttribute("aria-busy", "true");
      expect(screen.getByText(text)).toBe(before);
      await press("Check again");
      expect(count("POST")).toBe(1);
      await wait(RECHECK_MS + 100);

      expect(status()).not.toHaveTextContent(CHECKING);
      expect(button("Check again")).not.toHaveAttribute("aria-busy");
      expect(button("Check again")).toHaveFocus();
      // A live region reads only what is new.
      expect(screen.getByText(text)).not.toBe(before);
      expect(status()).not.toHaveTextContent(NOT_CHECKED);
    },
  );

  it("a press without a network fails at once", async () => {
    await open(connection("suspended"));
    onlineManager.setOnline(false);
    check = () => Promise.reject(new TypeError("Failed to fetch"));

    await press("Check again");
    await wait(100);

    expect(status()).toHaveTextContent(NOT_CHECKED);
  });

  it("an older answer that comes after the press does not end the check", async () => {
    await open(connection("not_installed"), { isReturn: true });
    const old: ((response: Response) => void)[] = [];
    state = () => new Promise((resolve) => old.push(resolve));
    await wait(10_000);
    expect(old).toHaveLength(1);

    await press("Retry");
    act(() => old[0]?.(answer(connection("not_installed"))));
    await wait(0);

    expect(status()).toHaveTextContent(CHECKING);
    expect(status()).not.toHaveTextContent(NOT_FINISHED);
  });

  it("a new status ends the wait at once", async () => {
    await open(connection("suspended"));
    check = () => answer(connection("suspended"), 202);
    await press("Check again");

    is("excess_permissions");
    await wait(2_000);

    expect(status()).toHaveTextContent(TOO_MUCH);
    expect(status()).not.toHaveTextContent(SUSPENDED);
    expect(status()).not.toHaveTextContent(CHECKING);
    expect(button("Check again")).toHaveFocus();
  });

  it.each([
    ["the server fails", () => refusal()],
    ["the limit is reached", () => refusal(429, "rate_limited")],
    ["there is no network", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("Check again when %s says that it could not check", async (_, fail) => {
    await open(connection("suspended"));
    check = fail;

    await press("Check again");
    await wait(100);

    expect(status()).toHaveTextContent(NOT_CHECKED);
    expect(status()).toHaveTextContent(SUSPENDED);
    expect(button("Check again")).toHaveFocus();
    check = () => answer(connection("suspended"), 202);
    await press("Check again");
    expect(status()).not.toHaveTextContent(NOT_CHECKED);
  });
});

describe("connected", () => {
  it("coming back much later to the state of the first load does not lead on again", async () => {
    const { client, unmount } = await open(connection("checking"));
    is("connected");
    await wait(2_000);
    expect(push).toHaveBeenCalledOnce();
    unmount();
    await wait(600_000);

    // The router keeps the page as the server gave it.
    await open(connection("checking"), { client, now: connection("connected") });
    await wait(2_000);

    expect(status()).toHaveTextContent("GitHub App installed");
    expect(push).toHaveBeenCalledOnce();
  });

  it("goes on after the way back from GitHub, also when the check had ended before", async () => {
    await open(connection("connected"), { isReturn: true });

    expect(push).toHaveBeenCalledExactlyOnceWith("/onboarding?step=scope");
    // So a reload, "Back" and a bookmark are no return.
    expect(window.location.search).toBe("");
    expect(window.history.state).toBe(ROUTER_STATE);
  });

  it("a page that the router shows again is no return, and waits for Continue", async () => {
    await open(connection("connected"), { isReturn: true, isAgain: true });
    await wait(20_000);

    expect(status()).toHaveTextContent("GitHub App installed");
    expect(push).not.toHaveBeenCalled();
  });

  it("a page that the router shows again tells nothing about an installation", async () => {
    await open(connection("not_installed"), { isReturn: true, isAgain: true });
    expect(status()).toBeEmptyDOMElement();
  });

  it("shows that it is installed, and waits for Continue", async () => {
    await open(connection("connected"));
    await wait(20_000);
    expect(status()).toHaveTextContent("GitHub App installed");
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: INSTALL_LINK })).toBeNull();

    await press("Continue");

    expect(push).toHaveBeenCalledExactlyOnceWith("/onboarding?step=scope");
  });

  it.each(["not_installed", "suspended", "excess_permissions"] as const)(
    "goes on to Scope when %s ends while the page is open",
    async (name) => {
      await open(connection(name));
      is("connected");
      await wait(10_000);

      expect(push).toHaveBeenCalledExactlyOnceWith("/onboarding?step=scope");
    },
  );

  it("an App that goes away while the page is open is not an installation that failed", async () => {
    await open(connection("connected"));
    is("not_installed");
    await wait(10_000);

    expect(status()).toHaveTextContent(UNINSTALLED);
    expect(status()).not.toHaveTextContent(NOT_FINISHED);
    expect(link(INSTALL_LINK)).toBeVisible();
  });
});

describe("after Scope found that the connection has ended", () => {
  const fromScope = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(LEFT_CONNECTED, "connected");
    return client;
  };

  it("says that the App is gone, and goes on when it is back", async () => {
    await open(connection("not_installed"), { client: fromScope() });
    expect(status()).toHaveTextContent(UNINSTALLED);

    is("connected");
    await wait(10_000);
    expect(push).toHaveBeenCalledExactlyOnceWith("/onboarding?step=scope");
  });

  it("waits for Continue if it was a mistake", async () => {
    await open(connection("connected"), { client: fromScope() });
    await wait(20_000);
    expect(push).not.toHaveBeenCalled();
    expect(button("Continue")).toBeVisible();
  });
});

describe("the connection error of the last sync, with the link to the App settings", () => {
  const failed = { lastSyncError: "connection_error" } as const;

  it("does not stop the way to Scope when the installation is found", async () => {
    await open(connection("checking"));
    is("connected", { ...failed, manageUrl: REGISTRATION });
    await wait(2_000);

    expect(push).toHaveBeenCalledExactlyOnceWith("/onboarding?step=scope");
  });

  it.each(["suspended", "excess_permissions", "not_installed"] as const)(
    "%s with the error does not go on",
    async (name) => {
      await open(connection(name, failed), { isReturn: true });
      await wait(20_000);
      expect(push).not.toHaveBeenCalled();
    },
  );

  it("while connected: the error, the link and the way on", async () => {
    await open(connection("connected", { ...failed, manageUrl: REGISTRATION }));

    expect(status()).toHaveTextContent(SYNC_ERROR);
    expect(link(SETTINGS_LINK)).toHaveAttribute("href", REGISTRATION);
    expect(push).not.toHaveBeenCalled();
    expect(button("Continue")).toBeVisible();
  });

  it("goes when a sync has succeeded", async () => {
    await open(connection("connected", { ...failed, manageUrl: REGISTRATION }));
    is("connected");
    await wait(10_000);

    expect(status()).not.toHaveTextContent(SYNC_ERROR);
    expect(status()).toHaveTextContent("GitHub App installed");
  });

  it("does not stop the way to Scope after the way back from GitHub", async () => {
    await open(connection("connected", { ...failed, manageUrl: REGISTRATION }), { isReturn: true });

    expect(push).toHaveBeenCalledExactlyOnceWith("/onboarding?step=scope");
  });

  it("without an installation: no dead link, the remedy is to install", async () => {
    await open(connection("not_installed", failed));

    expect(status()).toHaveTextContent(SYNC_ERROR);
    expect(screen.queryByText("Open GitHub App settings")).toBeNull();
    expect(link(INSTALL_LINK)).toBeVisible();
  });

  it.each(["suspended", "excess_permissions"] as const)(
    "while %s: both messages, and one link",
    async (name) => {
      await open(connection(name, failed));

      expect(status()).toHaveTextContent(SYNC_ERROR);
      expect(screen.getAllByRole("link", { name: SETTINGS_LINK })).toHaveLength(1);
    },
  );
});

describe("asking the server", () => {
  it("every 2 seconds during a check, and every 10 without one", async () => {
    await open(connection("checking"));
    const before = count("GET");
    await wait(10_000);
    expect(count("GET") - before).toBe(5);

    is("suspended");
    await wait(2_000);
    const later = count("GET");
    await wait(20_000);
    expect(count("GET") - later).toBe(2);
  });

  it("not in a hidden tab, and at once when the owner comes back", async () => {
    await open(connection("checking"));
    act(() => focusManager.setFocused(false));
    const before = count("GET");
    await wait(20_000);
    expect(count("GET")).toBe(before);

    is("connected");
    act(() => focusManager.setFocused(true));
    await wait(0);
    expect(count("GET")).toBe(before + 1);
    expect(push).toHaveBeenCalledOnce();
  });

  it("not after the session has ended, and not after the owner has left", async () => {
    const { unmount } = await open(connection("checking"));
    state = () => refusal(401, "unauthenticated");
    await wait(2_000);
    const ended = count("GET");
    await wait(30_000);
    expect(count("GET")).toBe(ended);
    unmount();

    await open(connection("checking"));
    cleanup();
    const left = count("GET");
    await wait(30_000);
    expect(count("GET")).toBe(left);
  });

  it("one failed answer keeps what is shown, and the next one counts", async () => {
    await open(connection("suspended"));
    state = () => refusal();
    await wait(10_000);
    expect(status()).toHaveTextContent(SUSPENDED);
    expect(status()).not.toHaveTextContent(NOT_CHECKED);

    is("connected");
    await wait(10_000);
    expect(push).toHaveBeenCalledOnce();
  });

  it("without a first answer it says so, and Retry reads again", async () => {
    let give: (response: Response) => void = () => {};
    state = () => new Promise((resolve) => (give = resolve));
    await open(null);
    expect(status()).toBeEmptyDOMElement();
    expect(document.querySelector("[data-slot=skeleton]")).not.toBeNull();
    act(() => give(refusal()));
    await wait(0);
    expect(status()).toHaveTextContent(NOT_CHECKED);
    expect(document.querySelector("[data-slot=skeleton]")).toBeNull();

    is("connected");
    await press("Retry");
    await wait(0);

    expect(status()).toHaveTextContent("GitHub App installed");
    expect(push).not.toHaveBeenCalled();
    expect(count("POST")).toBe(0);
  });

  it("offline without a first answer it does not wait for ever", async () => {
    onlineManager.setOnline(false);
    await open(null);

    expect(status()).toHaveTextContent(NOT_CHECKED);
  });
});

describe("the focus", () => {
  it("goes to the heading of the card when a change takes the focused control away", async () => {
    await open(connection("not_installed"));
    link(INSTALL_LINK).focus();

    is("suspended");
    await wait(10_000);

    expect(screen.getByRole("heading", { level: 2, name: "Connect GitHub" })).toHaveFocus();
  });

  it("stays where it is when a change leaves it alone", async () => {
    await open(connection("not_installed"));
    button("Why these permissions?").focus();

    is("suspended");
    await wait(10_000);

    expect(button("Why these permissions?")).toHaveFocus();
  });

  it.each(["never", "no longer"])("is not taken from an owner who has %s one", async (when) => {
    await open(connection("not_installed"));
    if (when === "no longer") {
      link(INSTALL_LINK).focus();
      link(INSTALL_LINK).blur();
    }

    is("suspended");
    await wait(10_000);

    expect(document.body).toHaveFocus();
  });
});

describe("the frame of the steps", () => {
  function Steps() {
    const [step, setStep] = useState<"connect" | "scope">("connect");
    return (
      <IntlProvider messages={CATALOGUE}>
        <Stepper current={step} />
        <StepCard step={step}>
          <button onClick={() => setStep(step === "connect" ? "scope" : "connect")}>Move</button>
        </StepCard>
      </IntlProvider>
    );
  }

  it("shows the place as a list and, for small screens, as one line", () => {
    render(<Steps />);

    const items = within(screen.getByRole("list", { name: "Setup steps" })).getAllByRole(
      "listitem",
    );
    expect(items.map((item) => item.textContent)).toEqual(["1Connect", "2Scope", "3Import"]);
    expect(items.map((item) => item.getAttribute("aria-current"))).toEqual(["step", null, null]);
    expect(screen.getByText("Step 1 of 3 · Connect")).toBeInTheDocument();
  });

  it("moves the focus to the heading of the new step, but not on load", async () => {
    render(<Steps />);
    expect(document.body).toHaveFocus();

    await press("Move");

    expect(screen.getByRole("heading", { level: 2, name: "Choose repositories" })).toHaveFocus();
    const [first] = within(screen.getByRole("list", { name: "Setup steps" })).getAllByRole(
      "listitem",
    );
    expect(first).toHaveTextContent("ConnectDone");
    await press("Move");
    expect(screen.getByRole("heading", { level: 2, name: "Connect GitHub" })).toHaveFocus();
  });

  it("loads again when the browser brings it back from its cache", () => {
    const stop = vi.fn<() => void>();
    reloadWhenRestored.mockReturnValue(stop);
    const { unmount } = render(<Steps />);
    expect(reloadWhenRestored).toHaveBeenCalledOnce();

    unmount();

    expect(stop).toHaveBeenCalledOnce();
  });
});

it("the sign for another site stays with the last letter", async () => {
  await open(connection("not_installed"));
  const last = link(INSTALL_LINK).querySelector(".whitespace-nowrap");
  expect(last).toHaveTextContent(/^\)$/);
  expect(last?.querySelector("svg")).not.toBeNull();
});

describe("axe", () => {
  it.each([
    ["first visit", connection("not_installed"), false],
    ["the installation did not finish", connection("not_installed"), true],
    ["checking", connection("checking"), true],
    ["suspended", connection("suspended"), false],
    ["too many permissions", connection("excess_permissions"), false],
    ["connected", connection("connected"), false],
    [
      "connected with an error",
      connection("connected", { lastSyncError: "connection_error", manageUrl: REGISTRATION }),
      false,
    ],
    ["loading", null, false],
  ])("finds nothing: %s", async (_, initial, isReturn) => {
    const { container } = await open(initial, { isReturn });
    await press("Why these permissions?");
    vi.useRealTimers();

    await expectNoAxeViolations(container);
  });
});
