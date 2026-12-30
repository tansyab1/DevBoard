import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import type { components } from "@/platform/http/api-types.gen";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { LEFT_CONNECTED } from "./connect-step";
import { ScopeStep } from "./scope-step";
import { StepCard } from "./stepper";

const { push, replace } = vi.hoisted(() => ({
  push: vi.fn<(address: string) => void>(),
  replace: vi.fn<(address: string) => void>(),
}));
vi.mock("next/navigation", () => {
  const router = { push, replace };
  return { useRouter: () => router };
});

type Schemas = components["schemas"];
type Preview = Schemas["ImportPreview"];
type Connection = Schemas["GithubConnection"];

const MANAGE = "https://github.com/settings/installations/42";
const SETTINGS_LINK = "Open GitHub App settings (opens GitHub)";
const CONTROLLED =
  "GitHub controls which repositories DevBoard can read. Change this in the GitHub App settings.";
/** Not approved yet, question 23. */
const NOTHING =
  "No repositories match these choices. Include forks or archived repositories to import them.";
const NOT_COUNTED = "Couldn't count the repositories.";
const NOT_STARTED = "Couldn't start the import.";

const answer = (data: unknown, status = 200) =>
  Response.json({ data, meta: { serverTime: "2026-12-29T06:05:00Z" } }, { status });
const refusal = (status = 500, code = "internal_error") =>
  Response.json(
    { code, status, title: code, requestId: "0198f2c4-7d1e-7c3a-9b52-3f6a1c2d4e5f" },
    { status },
  );
const noNetwork = () => Promise.reject(new TypeError("Failed to fetch"));

/** 45 repositories: 3 forks and 2 archived ones (R-004). */
function previewOf(forks: boolean, archived: boolean, change: Partial<Preview> = {}): Preview {
  const [excludedForks, excludedArchived] = [forks ? 0 : 3, archived ? 0 : 2];
  const willImport = 45 - excludedForks - excludedArchived;
  return { willImport, granted: 45, excludedForks, excludedArchived, purged: 0, ...change };
}
const connectionOf = (change: Partial<Connection> = {}): Connection => ({
  ...{ status: "connected", repositorySelection: "selected", grantedCount: 45, permissions: [] },
  ...{ installUrl: "https://github.com/apps/a/installations/new", manageUrl: MANAGE },
  ...{ lastSyncError: null, ...change },
});

type Answer = Response | Promise<Response>;
let settings: () => Answer;
let connection: () => Answer;
let preview: (forks: boolean, archived: boolean) => Answer;
let start: () => Answer;
const IMPORT_RUN = { id: "run-1", kind: "import", total: 42, finished: 1 } as const;
let activeRun: Schemas["SyncStatus"]["activeRun"];
let syncStatus: () => Answer;
let calls: { name: string; body: unknown }[];
const callsOf = (name: string) => calls.filter((call) => call.name.startsWith(name));
const POST = "POST /api/v1/imports";
const PREVIEW = "GET /api/v1/import-preview";

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  push.mockReset();
  replace.mockReset();
  calls = [];
  settings = () => answer({ includeForks: false, includeArchived: true });
  connection = () => answer(connectionOf());
  preview = (forks, archived) => answer(previewOf(forks, archived));
  start = () => answer({ id: "run-1" }, 202);
  activeRun = null;
  syncStatus = () => answer({ activeRun, apps: [] });
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (address, init) => {
      const url = new URL(address as string, "https://devboard.test");
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ name: `${init?.method} ${url.pathname}`, body });
      if (init?.method === "POST") return start();
      if (url.pathname.endsWith("/settings")) return settings();
      if (url.pathname.endsWith("/sync-status")) return syncStatus();
      if (url.pathname.endsWith("/github-connection")) return connection();
      return preview(
        url.searchParams.get("includeForks") === "true",
        url.searchParams.get("includeArchived") === "true",
      );
    }),
  );
});
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms + 50));
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
async function open(client = newClient()) {
  const view = render(
    <IntlProvider messages={CATALOGUE}>
      <QueryClientProvider client={client}>
        <main>
          <h1>Set up DevBoard</h1>
          <StepCard step="scope">
            <ScopeStep />
          </StepCard>
        </main>
      </QueryClientProvider>
    </IntlProvider>,
  );
  await wait(0);
  await wait(0);
  return { ...view, client };
}
const forks = () => screen.getByRole("switch", { name: "Include forks" });
const archived = () => screen.getByRole("switch", { name: "Include archived repositories" });
/** The one that tells the numbers. */
const result = () => {
  const found = document.querySelector<HTMLElement>("[data-slot=scope-result]");
  if (!found) throw new Error("No region for the numbers.");
  return found;
};
const loading = () => document.querySelector("[data-slot=scope-loading]");
const button = (name: string) => screen.getByRole("button", { name });
const startButton = () => button("Start import");
const click = async (element: HTMLElement) => {
  await userEvent.click(element);
  await wait(0);
};

describe("the choices", () => {
  it("forks off, archived on", async () => {
    await open();

    expect(forks()).not.toBeChecked();
    expect(forks()).toHaveAccessibleDescription(
      "Import repositories you forked from someone else.",
    );
    expect(archived()).toBeChecked();
    expect(archived()).toHaveAccessibleDescription("Import repositories you archived on GitHub.");
    expect(result()).toHaveTextContent(/^42 repositories will be imported \(3 forks excluded\)$/);
  });

  it("begins with the choices of the last import", async () => {
    settings = () => answer({ includeForks: true, includeArchived: false });
    await open();

    expect(forks()).toBeChecked();
    expect(archived()).not.toBeChecked();
    expect(result()).toHaveTextContent("43 repositories will be imported");
    expect(callsOf(PREVIEW)).toHaveLength(1);
  });

  it("the count follows the switches", async () => {
    await open();

    await click(forks());
    expect(result()).toHaveTextContent(/^45 repositories will be imported$/);
    await click(forks());
    await click(archived());
    expect(result()).toHaveTextContent(
      /^40 repositories will be imported \(3 forks and 2 archived repositories excluded\)$/,
    );
  });

  it("shows no old number while the new one is on its way", async () => {
    await open();
    let give: (response: Response) => void = () => {};
    preview = () => new Promise((resolve) => (give = resolve));

    await click(forks());
    expect(forks()).toBeChecked();
    expect(result()).toBeEmptyDOMElement();
    expect(loading()).not.toBeNull();
    expect(startButton()).toHaveAttribute("aria-disabled", "true");
    await click(startButton());
    expect(callsOf(POST)).toHaveLength(0);

    act(() => give(answer(previewOf(true, true))));
    await wait(0);
    expect(result()).toHaveTextContent("45 repositories");
    expect(startButton()).not.toHaveAttribute("aria-disabled");
  });

  it("an older answer that comes after a newer one changes nothing", async () => {
    await open();
    const waiting = new Map<string, (response: Response) => void>();
    preview = (withForks, withArchived) =>
      new Promise((resolve) => waiting.set(`${withForks} ${withArchived}`, resolve));
    await click(forks());
    await click(archived());

    act(() => waiting.get("true false")?.(answer(previewOf(true, false))));
    await wait(0);
    expect(result()).toHaveTextContent("43 repositories");
    act(() => waiting.get("true true")?.(answer(previewOf(true, true))));
    await wait(0);

    expect(result()).toHaveTextContent("43 repositories");
  });

  it("Back keeps the choices", async () => {
    const { client, unmount } = await open();
    await click(forks());
    await click(archived());
    await click(button("Back"));
    expect(push).toHaveBeenCalledExactlyOnceWith("/onboarding");
    unmount();
    await wait(600_000);

    await open(client);

    expect(forks()).toBeChecked();
    expect(archived()).not.toBeChecked();
    expect(callsOf(POST)).toHaveLength(0);
  });

  it("the button to start tells the number too", async () => {
    await open();
    expect(startButton()).toHaveAccessibleDescription(
      "42 repositories will be imported (3 forks excluded)",
    );
  });

  it("Back comes before Start import", async () => {
    await open();
    expect(button("Back").compareDocumentPosition(startButton())).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("states the personal-account limit", async () => {
    await open();
    expect(
      screen.getByText(
        "DevBoard reads repositories owned by your personal GitHub account. Organisation repositories aren't supported.",
      ),
    ).toBeVisible();
  });

  it("without the saved choices it offers none, and Retry reads them", async () => {
    settings = () => refusal();
    await open();
    expect(result()).toHaveTextContent(NOT_COUNTED);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(callsOf(PREVIEW)).toHaveLength(0);
    expect(startButton()).toHaveAttribute("aria-disabled", "true");

    settings = () => answer({ includeForks: true, includeArchived: true });
    await click(button("Retry"));
    await wait(0);

    expect(forks()).toBeChecked();
    expect(result()).toHaveTextContent("45 repositories");
  });
});

describe("the grant of GitHub", () => {
  const all = () => screen.getByRole("radio", { name: "All repositories" });
  const selected = () =>
    screen.getByRole("radio", { name: "Only selected repositories (chosen on GitHub)" });

  it("choosing another grant changes nothing and links to GitHub", async () => {
    await open();
    expect(selected()).toBeChecked();
    expect(screen.queryByText(CONTROLLED)).toBeNull();

    await click(all());

    expect(screen.getByText(CONTROLLED)).toBeVisible();
    expect(screen.getByRole("link", { name: SETTINGS_LINK })).toHaveAttribute("href", MANAGE);
    expect(calls.filter(({ name }) => !name.startsWith("GET"))).toEqual([]);
    expect(result()).toHaveTextContent("42 repositories");
    expect(startButton()).not.toHaveAttribute("aria-disabled");
    await click(selected());
    expect(screen.queryByText(CONTROLLED)).toBeNull();
  });

  it("shows a change on GitHub, and then needs no hint", async () => {
    await open();
    await click(all());
    connection = () => answer(connectionOf({ repositorySelection: "all" }));
    await wait(10_000);

    expect(all()).toBeChecked();
    expect(screen.queryByText(CONTROLLED)).toBeNull();
  });
});

describe("what would be imported", () => {
  const is = (change: Partial<Preview>) => {
    preview = (withForks, withArchived) => answer(previewOf(withForks, withArchived, change));
  };

  it("0 repositories", async () => {
    is({ willImport: 0, granted: 0, excludedForks: 0 });
    connection = () => answer(connectionOf({ grantedCount: 0 }));
    await open();

    expect(
      screen.getByRole("heading", { level: 3, name: "No repositories were shared with DevBoard" }),
    ).toBeVisible();
    expect(result()).toHaveTextContent(
      "Adjust the GitHub App's repository access, then come back.",
    );
    expect(screen.getByRole("link", { name: SETTINGS_LINK })).toHaveAttribute("href", MANAGE);
    expect(screen.queryByRole("button", { name: "Start import" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(button("Back")).toBeVisible();

    is({});
    await wait(10_000);
    expect(result()).toHaveTextContent("42 repositories");
    expect(startButton()).toBeVisible();
  });

  it("Check again after a change on GitHub: asks often, and ends by itself", async () => {
    is({ willImport: 0, granted: 0, excludedForks: 0 });
    connection = () => answer(connectionOf({ grantedCount: 0 }));
    await open();
    start = () => answer(connectionOf(), 202);

    await click(button("Check again"));
    expect(callsOf("POST /api/v1/github-connection/checks")).toHaveLength(1);
    expect(button("Check again")).toHaveAttribute("aria-busy", "true");
    const before = callsOf(PREVIEW).length;
    await wait(6_000);
    expect(callsOf(PREVIEW).length - before).toBeGreaterThanOrEqual(2);
    await wait(9_500);
    expect(button("Check again")).not.toHaveAttribute("aria-busy");
    expect(button("Check again")).toHaveFocus();

    await click(button("Check again"));
    is({});
    await wait(2_000);
    expect(result()).toHaveTextContent("42 repositories");
    expect(screen.getByRole("heading", { level: 2, name: "Choose repositories" })).toHaveFocus();
  });

  it("Check again that cannot start says so", async () => {
    is({ willImport: 0, granted: 0, excludedForks: 0 });
    connection = () => answer(connectionOf({ grantedCount: 0 }));
    await open();
    start = () => refusal(429, "rate_limited");
    await click(button("Check again"));

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't check the GitHub connection.");
    expect(button("Check again")).not.toHaveAttribute("aria-busy");
  });

  it("all left out: says so and starts nothing", async () => {
    is({ willImport: 0, granted: 3 });
    await open();

    expect(result()).toHaveTextContent(NOTHING);
    expect(forks()).toBeVisible();
    await click(startButton());
    expect(callsOf(POST)).toHaveLength(0);
  });

  it("0 repositories after an earlier purge: the same, because those may not be shared any more", async () => {
    is({ willImport: 0, granted: 0, excludedForks: 0, purged: 2 });
    connection = () => answer(connectionOf({ grantedCount: 0 }));
    await open();

    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
      "No repositories were shared with DevBoard",
    );
    expect(button("Check again")).toBeVisible();
  });

  it("all hidden: they are shared, so it only tells that none will be imported", async () => {
    is({ willImport: 0, granted: 0, excludedForks: 0 });
    await open();

    expect(result()).toHaveTextContent(/^0 repositories will be imported$/);
    expect(startButton()).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
  });

  it("one, and a thousand", async () => {
    is({ willImport: 1, granted: 2, excludedForks: 1 });
    const { unmount } = await open();
    expect(result()).toHaveTextContent(/^1 repository will be imported \(1 fork excluded\)$/);
    unmount();

    is({ willImport: 1_000, granted: 1_000, excludedForks: 0 });
    await open();
    expect(result()).toHaveTextContent(/^1,000 repositories will be imported$/);
  });

  it("preview failed with Retry", async () => {
    preview = () => refusal();
    await open();
    expect(result()).toHaveTextContent(NOT_COUNTED);
    expect(startButton()).toHaveAttribute("aria-disabled", "true");

    let give: (response: Response) => void = () => {};
    preview = () => new Promise((resolve) => (give = resolve));
    button("Retry").focus();
    await click(button("Retry"));
    expect(button("Retry")).toHaveAttribute("aria-busy", "true");
    expect(button("Retry")).toHaveFocus();
    act(() => give(answer(previewOf(false, true))));
    await wait(0);

    expect(result()).toHaveTextContent("42 repositories");
    expect(screen.getByRole("heading", { level: 2, name: "Choose repositories" })).toHaveFocus();
  });

  it("offline it says so instead of waiting for ever", async () => {
    const { client } = await open();
    onlineManager.setOnline(false);
    await click(forks());
    expect(result()).toHaveTextContent(NOT_COUNTED);
    client.clear();
  });

  it("a later failure keeps the number, and the same number is not told again", async () => {
    await open();
    const line = result().firstElementChild;
    preview = () => refusal();
    await wait(10_000);
    expect(result().firstElementChild).toBe(line);

    preview = (withForks, withArchived) => answer(previewOf(withForks, withArchived));
    await wait(10_000);
    expect(result().firstElementChild).toBe(line);
  });
});

describe("Start import", () => {
  it("sends the choices once and goes on to Import", async () => {
    await open();
    await click(forks());
    let give: (response: Response) => void = () => {};
    start = () => new Promise((resolve) => (give = resolve));

    await userEvent.dblClick(startButton());
    expect(startButton()).toHaveAttribute("aria-busy", "true");
    expect(callsOf(POST)).toHaveLength(1);
    expect(callsOf(POST)[0]?.body).toEqual({ includeForks: true, includeArchived: true });
    expect(replace).not.toHaveBeenCalled();
    act(() => give(answer({ id: "run-1" }, 202)));
    await wait(0);

    // Not `push`: "Back" of the browser leads to Connect and not to a second start.
    expect(replace).toHaveBeenCalledExactlyOnceWith("/onboarding?step=import");
    await click(startButton());
    expect(callsOf(POST)).toHaveLength(1);
  });

  it("the import can be another one that ran already, so the choices are read again after it", async () => {
    const { client, unmount } = await open();
    await click(forks());
    await click(startButton());
    expect(replace).toHaveBeenCalledOnce();
    unmount();

    // The server keeps the choices with which that import began.
    let give: (response: Response) => void = () => {};
    settings = () => new Promise((resolve) => (give = resolve));
    await open(client);
    expect(screen.queryByRole("switch")).toBeNull();
    act(() => give(answer({ includeForks: false, includeArchived: false })));
    await wait(0);

    expect(forks()).not.toBeChecked();
    expect(archived()).not.toBeChecked();
  });

  it.each([
    ["no answer", noNetwork],
    ["an error of the server", () => refusal()],
    ["an answer of a proxy", () => new Response("<html>", { status: 503 })],
  ])("%s, but the import runs: goes on to it", async (_, fail) => {
    await open();
    start = fail;
    activeRun = { ...IMPORT_RUN };
    await click(startButton());

    expect(replace).toHaveBeenCalledExactlyOnceWith("/onboarding?step=import");
    expect(screen.queryByRole("alert")).toBeNull();
    await click(startButton());
    expect(callsOf(POST)).toHaveLength(1);
  });

  it.each([
    ["another run", () => ({ ...IMPORT_RUN, kind: "refresh_all" as const })],
    ["nothing", () => null],
  ])("no answer, and %s runs: says that it did not start", async (_, run) => {
    await open();
    start = noNetwork;
    activeRun = run();
    await click(startButton());
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_STARTED);
    expect(replace).not.toHaveBeenCalled();
  });

  it("no answer to either question: says that it did not start, and a second press may", async () => {
    await open();
    start = noNetwork;
    syncStatus = noNetwork;
    await click(startButton());
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_STARTED);

    start = () => answer({ id: "run-1" }, 202);
    await click(startButton());
    expect(replace).toHaveBeenCalledExactlyOnceWith("/onboarding?step=import");
  });

  it("a refusal is an answer: it does not look for an import", async () => {
    await open();
    start = () => refusal(429, "rate_limited");
    activeRun = { ...IMPORT_RUN };
    await click(startButton());
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_STARTED);
    expect(callsOf("GET /api/v1/sync-status")).toHaveLength(0);
  });

  it("keeps the choices as they are while it starts", async () => {
    await open();
    start = () => new Promise(() => {});
    await click(startButton());

    expect(forks()).toBeDisabled();
    expect(archived()).toBeDisabled();
  });

  it.each([
    ["the limit is reached", () => refusal(429, "rate_limited")],
    ["the server fails", () => refusal()],
    ["the server is away", () => new Response("<html>", { status: 503 })],
    ["there is no network", noNetwork],
  ])("when %s it says so, and a second press starts it", async (_, fail) => {
    await open();
    start = fail;
    await click(startButton());

    expect(screen.getByRole("alert")).toHaveTextContent(NOT_STARTED);
    expect(startButton()).toHaveFocus();
    expect(replace).not.toHaveBeenCalled();
    start = () => answer({ id: "run-1" }, 202);
    await click(startButton());
    expect(replace).toHaveBeenCalledOnce();
  });

  it("a press without a network fails at once", async () => {
    await open();
    onlineManager.setOnline(false);
    start = noNetwork;
    await click(startButton());
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_STARTED);
  });

  it("nothing left to import: counts again at once", async () => {
    await open();
    start = () => refusal(409, "no_visible_apps");
    preview = () => answer(previewOf(false, true, { willImport: 0, granted: 3 }));
    await click(startButton());

    expect(screen.getByRole("alert")).toHaveTextContent(NOT_STARTED);
    expect(result()).toHaveTextContent(NOTHING);
    await click(forks());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the end of the connection", () => {
  it("the start finds none: back to Connect, which says why", async () => {
    await open();
    start = () => refusal(409, "not_connected");
    await click(startButton());

    expect(replace).toHaveBeenCalledExactlyOnceWith("/onboarding");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the preview finds none: back to Connect", async () => {
    preview = () => refusal(409, "not_connected");
    await open();
    expect(replace).toHaveBeenCalledExactlyOnceWith("/onboarding");
    expect(result()).not.toHaveTextContent(NOT_COUNTED);
  });

  it.each(["suspended", "excess_permissions", "not_installed"] as const)(
    "%s while the page is open: back to Connect once",
    async (status) => {
      const { client } = await open();
      expect(client.getQueryData(LEFT_CONNECTED)).toBeUndefined();
      connection = () => answer(connectionOf({ status }));
      await wait(30_000);
      expect(replace).toHaveBeenCalledExactlyOnceWith("/onboarding");
      // So that Connect tells the change, also that of an App that was removed.
      expect(client.getQueryData(LEFT_CONNECTED)).toBe("connected");
    },
  );
});

describe("asking the server", () => {
  it("every 10 seconds, but not in a hidden tab", async () => {
    await open();
    const before = callsOf(PREVIEW).length;
    await wait(20_000);
    expect(callsOf(PREVIEW).length - before).toBe(2);

    act(() => focusManager.setFocused(false));
    await wait(30_000);
    expect(callsOf(PREVIEW).length - before).toBe(2);
  });

  it("not after the session has ended, and not after the owner has left", async () => {
    const { unmount } = await open();
    preview = () => refusal(401, "unauthenticated");
    await wait(10_000);
    const ended = callsOf(PREVIEW).length;
    await wait(30_000);
    expect(callsOf(PREVIEW)).toHaveLength(ended);

    unmount();
    const left = calls.length;
    await wait(30_000);
    expect(calls).toHaveLength(left);
  });
});

it("the region is there before its first text, and shows its place meanwhile", async () => {
  settings = () => new Promise(() => {});
  connection = () => new Promise(() => {});
  await open();

  expect(result()).toHaveAttribute("role", "status");
  expect(result()).toBeEmptyDOMElement();
  expect(loading()).not.toBeNull();
});

describe("axe", () => {
  it.each([
    ["the count", () => Promise.resolve()],
    [
      "another grant",
      () => userEvent.click(screen.getByRole("radio", { name: "All repositories" })),
    ],
  ])("finds nothing: %s", async (_, act_) => {
    const { container } = await open();
    await act_();
    await wait(0);
    vi.useRealTimers();
    await expectNoAxeViolations(container);
  });

  it.each([
    [
      "empty",
      () => answer(previewOf(false, true, { willImport: 0, granted: 0, excludedForks: 0 })),
    ],
    ["failed", () => refusal()],
    ["loading", () => new Promise<Response>(() => {})],
  ])("finds nothing: %s", async (_, wanted) => {
    preview = wanted;
    const { container } = await open();
    vi.useRealTimers();
    await expectNoAxeViolations(container);
  });
});
