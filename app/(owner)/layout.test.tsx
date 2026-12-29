import { useMutation, useQuery } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RootLayout from "@/app/layout";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useServerNow } from "@/lib/datetime/server-clock-provider";
import { ApiError, NoAnswerError } from "@/platform/http/client";
import { leaveOwnerPages } from "@/lib/leave-owner-pages";
import OwnerLayout, { viewport } from "./layout";
import OverviewPage, { generateMetadata } from "./page";

const mocks = vi.hoisted(() => ({
  requireOwnerPage: vi.fn<() => Promise<void>>(),
  readServerTime: vi.fn<() => Promise<Date>>(),
  cookie: vi.fn<(name: string) => { value: string } | undefined>(),
  appUrl: vi.fn<() => string>(),
}));
vi.mock("@/features/auth/infrastructure/owner-page", () => ({
  requireOwnerPage: mocks.requireOwnerPage,
}));
// It reads the database. tests/integration/sign-out.test.ts renders it.
vi.mock("./_slots/owner-menu", () => ({ OwnerMenu: () => null }));
vi.mock("./server-time", () => ({ readServerTime: mocks.readServerTime }));
vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ get: mocks.cookie }),
  headers: () => Promise.resolve(new Headers()),
}));
vi.mock("@/lib/leave-owner-pages");
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  useRouter: () => ({ push: () => undefined }),
}));
vi.mock("@/platform/config", () => ({ getConfig: () => ({ appUrl: mocks.appUrl() }) }));

const NOW = new Date("2026-12-24T09:00:00Z");

beforeEach(() => {
  mocks.requireOwnerPage.mockResolvedValue();
  mocks.readServerTime.mockResolvedValue(NOW);
  mocks.appUrl.mockReturnValue("https://devboard.test");
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  act(() => toast.dismiss());
  cleanup();
});

const open = async (children: ReactNode) => render(await OwnerLayout({ children }));

describe("providers", () => {
  it("a toast, a tooltip and a query work on an owner page", async () => {
    const Example = () => {
      const { data } = useQuery({ queryKey: ["apps"], queryFn: () => Promise.resolve("48 apps") });
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button onClick={() => toast.success("Synced")}>{data}</Button>
          </TooltipTrigger>
          <TooltipContent>Shows a toast</TooltipContent>
        </Tooltip>
      );
    };
    await open(<Example />);

    const button = await screen.findByRole("button", { name: "48 apps" });
    act(() => button.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Shows a toast");
    await userEvent.click(button);

    const message = await screen.findByText("Synced");
    expect(screen.getByRole("main")).not.toContainElement(message);
    expect(screen.getAllByRole("region", { name: /Notifications/ })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
  });

  it("an age counts from the time of the database", async () => {
    const Age = () => <p>{new Date(useServerNow()).toISOString().slice(0, 16)}</p>;

    await open(<Age />);

    expect(screen.getByText("2026-12-24T09:00")).toBeVisible();
  });

  const failing = async (error: Error) => {
    const queryFn = vi.fn(() => Promise.reject(error));
    const Example = () => {
      const { isError } = useQuery({ queryKey: ["apps"], queryFn, retryDelay: 0 });
      return <p>{isError ? "Failed" : "Loading"}</p>;
    };
    await open(<Example />);
    await waitFor(() => expect(screen.getByText("Failed")).toBeVisible());
    return queryFn.mock.calls.length;
  };

  it("repeats a query that got no answer, but not one that the server refused", async () => {
    expect(await failing(new NoAnswerError("timeout"))).toBe(3);
    cleanup();
    expect(await failing(new ApiError("internal_error", 500, "id", [], undefined))).toBe(3);
    cleanup();
    expect(await failing(new ApiError("rate_limited", 429, "id", [], 60))).toBe(1);
  });

  const ended = () => new ApiError("unauthenticated", 401, "id", [], undefined);

  it("goes to the sign-in page once when several requests find that the session has ended", async () => {
    const Example = () => {
      const queryFn = () => Promise.reject(ended());
      const first = useQuery({ queryKey: ["first"], queryFn });
      const second = useQuery({ queryKey: ["second"], queryFn });
      const { mutate, isError } = useMutation({ mutationFn: queryFn });
      const isDone = first.isError && second.isError && isError;
      return <button onClick={() => mutate()}>{isDone ? "All failed" : "Save"}</button>;
    };
    await open(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("button", { name: "All failed" })).toBeVisible();
    expect(vi.mocked(leaveOwnerPages).mock.calls).toEqual([["/sign-in"]]);
  });

  it("a query alone can find it", async () => {
    await failing(ended());

    expect(leaveOwnerPages).toHaveBeenCalledExactlyOnceWith("/sign-in");
  });

  it("a change alone can find it too", async () => {
    const Example = () => {
      const { mutate } = useMutation({ mutationFn: () => Promise.reject(ended()) });
      return <button onClick={() => mutate()}>Save</button>;
    };
    await open(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(leaveOwnerPages).toHaveBeenCalledExactlyOnceWith("/sign-in"));
  });

  it("stays after every other failure, and if a query handles the end itself", async () => {
    await failing(new ApiError("csrf_rejected", 403, "id", [], undefined));
    cleanup();
    await failing(new ApiError("rate_limited", 429, "id", [], 60));
    cleanup();
    await failing(new NoAnswerError("timeout"));
    cleanup();
    const Example = () => {
      const queryFn = () => Promise.reject(ended()).catch(() => "Signed out");
      return <p>{useQuery({ queryKey: ["own"], queryFn }).data}</p>;
    };
    await open(<Example />);

    expect(await screen.findByText("Signed out")).toBeVisible();
    expect(leaveOwnerPages).not.toHaveBeenCalled();
  });
});

describe("the layout", () => {
  it("the theme file and the catalogue reach the page", async () => {
    const html = renderToStaticMarkup(
      await RootLayout({ children: await OwnerLayout({ children: await OverviewPage() }) }),
    );

    expect(html).toContain("Skip to main content");
    expect(html).toContain("<h1>Overview</h1>");
    const read = (name: string) => readFileSync(join(import.meta.dirname, "..", name), "utf8");
    expect(read("globals.css")).toContain('@import "./theme.css"');
    expect(read("layout.tsx")).toContain('import "./globals.css"');
  });

  it.each([
    ["https://devboard.test", "__Host-devboard_sidebar"],
    ["http://localhost:3000", "devboard_sidebar"],
  ])("reads the stored sidebar at %s", async (appUrl, name) => {
    mocks.appUrl.mockReturnValue(appUrl);
    mocks.cookie.mockImplementation((asked) => (asked === name ? { value: "closed" } : undefined));

    await open(<h1>Page</h1>);

    expect(document.querySelector("[data-slot=sidebar]")).toHaveAttribute(
      "data-state",
      "collapsed",
    );
  });

  it("another value in the cookie is the default, and it reaches no page", async () => {
    mocks.cookie.mockReturnValue({ value: '"><script>marker</script>' });

    const { container } = await open(<h1>Page</h1>);

    expect(document.querySelector("[data-slot=sidebar]")).toHaveAttribute("data-state", "expanded");
    expect(container.innerHTML).not.toContain("marker");
  });

  it("uses the whole screen of a phone, so the bottom bar can leave room for the safe area", () => {
    expect(viewport).toEqual({ viewportFit: "cover" });
  });

  it("the overview has its own title", async () => {
    expect(await generateMetadata()).toEqual({ title: "Overview" });
  });
});
